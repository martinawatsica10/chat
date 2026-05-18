import ast
import json
from typing import Any, Dict, List

import frappe
from frappe import _
from frappe.utils import cint

from chat.utils import get_full_name, get_chat_settings_doc, user_has_marked_room_read
from chat.utils.presence import peer_last_seen_iso_for_room_row
from chat.utils.room_read_state import ensure_room_read_state, get_unread_count


def _coerce_user_list(users: Any) -> List[str]:
    if users is None:
        return []
    if isinstance(users, (list, tuple)):
        return [str(u).strip() for u in users if u is not None and str(u).strip()]
    if isinstance(users, str):
        raw = users.strip()
        if not raw:
            return []
        try:
            parsed = ast.literal_eval(raw)
            if isinstance(parsed, (list, tuple)):
                return [str(u).strip() for u in parsed if u is not None and str(u).strip()]
        except (ValueError, SyntaxError):
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    return [str(u).strip() for u in parsed if u is not None and str(u).strip()]
            except (ValueError, TypeError):
                pass
        return [raw]
    return [str(users)]


def desk_caller_id_from_user_key(user_key: str | None) -> str:
    """Best-effort phone / caller ID from User (email or username) or empty."""
    if not user_key:
        return ""
    user_key = user_key.strip()
    data = frappe.db.get_value(
        "User",
        {"email": user_key},
        ["mobile_no", "phone"],
        as_dict=True,
    )
    if not data:
        data = frappe.db.get_value(
            "User",
            user_key,
            ["mobile_no", "phone"],
            as_dict=True,
        )
    if not data:
        return ""
    return (data.get("mobile_no") or data.get("phone") or "").strip()


def _room_row_caller_id(room: dict) -> str:
    if room.get("type") == "Direct" and room.get("opposite_person_email"):
        return desk_caller_id_from_user_key(room["opposite_person_email"])
    if room.get("type") == "Guest" and room.get("guest_email"):
        return (frappe.db.get_value("Chat Profile", room["guest_email"], "phone") or "").strip()
    return ""


def _participant_email(ref: str | None) -> str | None:
    ref = (ref or "").strip()
    if not ref:
        return None
    if "@" in ref:
        return ref
    return frappe.db.get_value("User", ref, "email")


def _realtime_route_user(ref: str | None) -> str:
    ref = (ref or "").strip()
    if not ref:
        return ref
    if frappe.db.exists("User", ref):
        return ref
    uname = frappe.db.get_value("User", {"email": ref}, "name")
    return uname or ref


@frappe.whitelist()
def get(email: str) -> List[Dict]:
    """Get all the rooms for a user

    Args:
        email (str): Email of user requests all rooms

    """
    room_doctype = frappe.qb.DocType('Chat Room')

    all_rooms = (
        frappe.qb.from_(room_doctype)
        .select('name', 'modified', 'last_message', 'is_read', 'room_name', 'members', 'type')
        .where((room_doctype.type.like('Guest') | room_doctype.members.like(f'%{email}%')))

    ).run(as_dict=True)

    user_rooms = []

    for room in all_rooms:
        if room['type'] == 'Direct':
            members = room['members'].split(', ')
            room['room_name'] = get_full_name(
                members[0]) if email == members[1] else get_full_name(members[1])
            room['opposite_person_email'] = members[0] if members[1] == email else members[1]
        if room['type'] == 'Guest':
            room_doc = frappe.get_cached_doc("Chat Room", room['name'])
            users = room_doc.users
            if not users:
                users = get_chat_settings_doc().chat_operators
            if email not in [u.user for u in users]:
                continue
            room["members"] = ", ".join(room_doc.get_members())
            guest_pk = frappe.db.get_value("Chat Room", room["name"], "guest")
            if guest_pk:
                room["guest_email"] = frappe.db.get_value("Chat Profile", guest_pk, "email")
        room['is_read'] = 1 if user_has_marked_room_read(room.get('is_read'), email) else 0
        ensure_room_read_state(room['name'], email)
        room["unread_count"] = get_unread_count(room['name'], email)
        room["caller_id"] = _room_row_caller_id(room)
        room["peer_last_seen"] = peer_last_seen_iso_for_room_row(room, email)
        user_rooms.append(room)

    user_rooms.sort(key=lambda room: comparator(room))
    return user_rooms


def _direct_room_pair_key(members_csv: str) -> frozenset:
    parts = [
        (_participant_email(p) or p.strip()).lower()
        for p in members_csv.split(",")
        if (p or "").strip()
    ]
    return frozenset(parts)


@frappe.whitelist()
def create_private(room_name, users, type):
    """Create a new private room

    Args:
        room_name (str): Room name
        users: list/tuple or JSON / literal string of user identifiers (email or User name)
    """
    raw = _coerce_user_list(users)
    seen: set[str] = set()
    users: List[str] = []
    for u in raw:
        u = (u or "").strip()
        if not u or u in seen:
            continue
        seen.add(u)
        users.append(u)
    sess = frappe.session.user
    if sess not in seen:
        users.append(sess)

    member_emails: List[str] = []
    seen_email: set[str] = set()
    for u in users:
        em = (_participant_email(u) or u or "").strip()
        if not em:
            continue
        key = em.lower()
        if key in seen_email:
            continue
        seen_email.add(key)
        member_emails.append(em)
    members = ", ".join(member_emails)

    if type == "Direct":
        if len(member_emails) != 2:
            frappe.throw(
                _("Direct chat requires exactly one other participant."),
                title=_("Invalid participants"),
            )
        pair = _direct_room_pair_key(members)
        existing = frappe.get_all(
            "Chat Room",
            filters={"type": "Direct"},
            pluck="members",
        )
        for row_members in existing:
            if not row_members:
                continue
            if _direct_room_pair_key(row_members) == pair:
                frappe.throw(
                    _("A direct chat with this person already exists."),
                    title=_("Error"),
                )

    room_doc = get_private_room_doc(room_name, members, type).insert(ignore_permissions=True)

    profile = {
        "room_name": room_name,
        "last_message": room_doc.last_message,
        "last_date": room_doc.modified,
        "room": room_doc.name,
        "is_read": 0,
        "room_type": type,
        "members": members,
        "unread_count": 0,
        "caller_id": "",
    }

    if type == "Direct":
        profile["member_names"] = []
        for u in users:
            em = _participant_email(u) or u
            profile["member_names"].append({"name": get_full_name(em), "email": em})

    member_parts = [p.strip() for p in members.split(",") if p.strip()]

    for participant in users:
        profile_out = {**profile}
        viewer_resolved = _participant_email(participant) or participant
        viewer_email = (viewer_resolved or "").strip()
        row_peer: Dict = {
            "type": type,
            "members": members,
        }
        if type == "Direct":
            p_email = (_participant_email(participant) or "").lower()
            opp = None
            for row in profile.get("member_names") or []:
                rid = (row.get("email") or "").strip()
                if not rid:
                    continue
                r_em = (_participant_email(rid) or rid).lower()
                if r_em != p_email:
                    opp = rid
                    break
            profile_out["caller_id"] = desk_caller_id_from_user_key(opp) if opp else ""
            if len(member_parts) >= 2:
                em_a = _participant_email(member_parts[0]) or member_parts[0]
                em_b = _participant_email(member_parts[1]) or member_parts[1]
                profile_out["opposite_person_email"] = (
                    em_b if em_a.lower() == viewer_email.lower() else em_a
                )
                row_peer["opposite_person_email"] = profile_out["opposite_person_email"]
        elif type == "Group":
            profile_out["opposite_person_email"] = None

        profile_out["peer_last_seen"] = peer_last_seen_iso_for_room_row(
            row_peer, viewer_email
        )

        route = _realtime_route_user(participant)
        frappe.publish_realtime(
            event="private_room_creation",
            message=profile_out,
            user=route,
            after_commit=True,
        )


def get_private_room_doc(room_name, members, type):
    return frappe.get_doc({
        'doctype': 'Chat Room',
        'room_name': room_name,
        'members': members,
        'type': type,
    })


def comparator(key):
    return (
        -cint(key.get("unread_count") or 0),
        key["is_read"],
        reversor(key["modified"])
    )


class reversor:
    def __init__(self, obj):
        self.obj = obj

    def __eq__(self, other):
        return other.obj == self.obj

    def __gt__(self, other):
        return other.obj > self.obj
