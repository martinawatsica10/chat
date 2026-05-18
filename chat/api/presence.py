import frappe

from chat.utils import get_room_detail, is_user_allowed_in_room, raise_not_authorized_error
from chat.utils.presence import (
    peer_last_seen_iso_for_room_row,
    touch_desk_user,
    touch_guest_chat_profile,
)


@frappe.whitelist(allow_guest=True)
def touch_last_seen(room: str | None = None, email: str | None = None):
    """Record that the current chat user is active (updates their last_seen)."""
    room = (room or "").strip()
    email = (email or "").strip()

    if frappe.session.user == "Guest":
        if not room or not email:
            return {"ok": False}
        if not is_user_allowed_in_room(room, email, user="Guest"):
            raise_not_authorized_error()
        touch_guest_chat_profile(email)
        return {"ok": True}

    touch_desk_user(frappe.session.user)
    return {"ok": True}


@frappe.whitelist(allow_guest=True)
def get_peer_last_seen(room: str, email: str):
    """Return counterparty last_seen for a room the caller may access."""
    room = (room or "").strip()
    email = (email or "").strip()
    if not room or not email:
        return {"peer_last_seen": None}

    guest_session = frappe.session.user == "Guest"
    if not is_user_allowed_in_room(room, email, user="Guest" if guest_session else None):
        raise_not_authorized_error()

    detail = get_room_detail(room) or {}
    rtype = detail.get("type")
    members = detail.get("members") or ""

    row: dict = {"type": rtype, "members": members}

    if rtype == "Direct":
        part_list = [p.strip() for p in str(members).split(",") if p.strip()]
        if len(part_list) >= 2:
            row["opposite_person_email"] = (
                part_list[0] if part_list[1] == email else part_list[1]
            )
    elif rtype == "Guest":
        guest_link = (detail.get("guest") or "").strip()
        row["guest_email"] = guest_link
        room_doc = frappe.get_cached_doc("Chat Room", room)
        row["members"] = ", ".join(room_doc.get_members())

    iso = peer_last_seen_iso_for_room_row(row, email)
    return {"peer_last_seen": iso}
