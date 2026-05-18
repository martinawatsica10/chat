"""Last-seen timestamps for chat participants (desk users + guests)."""

import frappe
from frappe.utils import now_datetime


def last_seen_iso_for_email(address: str | None) -> str | None:
    """Return ISO datetime string for participant email, or None."""
    em = (address or "").strip()
    if not em:
        return None

    if frappe.db.exists("Chat Profile", em):
        rows = frappe.db.sql(
            "SELECT last_seen FROM `tabChat Profile` WHERE name=%s",
            (em,),
            as_dict=True,
        )
    else:
        user_name = frappe.db.get_value("User", {"email": em}, "name")
        if not user_name:
            return None
        rows = frappe.db.sql(
            "SELECT last_seen FROM `tabChat User Settings` WHERE name=%s",
            (user_name,),
            as_dict=True,
        )

    if not rows:
        return None
    raw = rows[0].get("last_seen")
    if not raw:
        return None
    if hasattr(raw, "isoformat"):
        return raw.isoformat()
    return str(raw)


def peer_last_seen_iso_for_room_row(room: dict, viewer_email: str) -> str | None:
    """Pick the relevant counterparty and return their last_seen ISO (Direct / Guest only)."""
    rtype = room.get("type")
    viewer = (viewer_email or "").strip().lower()

    if rtype == "Direct":
        opp = room.get("opposite_person_email")
        return last_seen_iso_for_email(opp)

    if rtype == "Guest":
        guest_email = (room.get("guest_email") or "").strip()
        if not guest_email:
            return None
        guest_lc = guest_email.lower()
        if viewer != guest_lc:
            return last_seen_iso_for_email(guest_email)
        members_raw = room.get("members") or ""
        parts = [p.strip() for p in str(members_raw).replace(",", " ").split() if p.strip()]
        for part in parts:
            if part.lower() == guest_lc:
                continue
            if "@" in part:
                return last_seen_iso_for_email(part)
        return None

    return None


def touch_desk_user(user: str) -> None:
    """Persist last_seen for a desk User.name (bypasses docperms for the row)."""
    if not user or user == "Guest":
        return
    now = now_datetime()
    if not frappe.db.exists("Chat User Settings", user):
        doc = frappe.get_doc(
            {
                "doctype": "Chat User Settings",
                "user": user,
                "enable_message_tone": 1,
                "enable_notifications": 1,
                "last_seen": now,
            }
        )
        doc.insert(ignore_permissions=True)
    else:
        frappe.db.sql(
            "UPDATE `tabChat User Settings` SET `last_seen`=%s WHERE `name`=%s",
            (now, user),
        )


def touch_guest_chat_profile(email: str) -> None:
    em = (email or "").strip()
    if not em or not frappe.db.exists("Chat Profile", em):
        return
    frappe.db.sql(
        "UPDATE `tabChat Profile` SET `last_seen`=%s WHERE `name`=%s",
        (now_datetime(), em),
    )


def record_chat_activity_for_sender(sender_user: str, sender_email: str) -> None:
    """Update last_seen when a message is sent (or equivalent activity)."""
    if sender_user == "Guest":
        touch_guest_chat_profile(sender_email)
    else:
        touch_desk_user(frappe.session.user)
