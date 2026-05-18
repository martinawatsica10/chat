import frappe
from frappe import _
from frappe.utils import validate_email_address
from chat.utils import get_chat_settings_doc
from chat.utils.presence import last_seen_iso_for_email, peer_last_seen_iso_for_room_row
from typing import Tuple, Dict
from functools import wraps


def validate_room_kwargs(function):
    @wraps(function)
    def _validator(**kwargs):
        if not kwargs["full_name"]:
            frappe.throw(title="Error", msg=_("Full Name is required"))
        if not kwargs["message"]:
            frappe.throw(title="Error", msg=_("Message is too short"))
        validate_email_address(kwargs["email"], throw=True)
        return function(**kwargs)

    return _validator


def generate_guest_room(email: str, full_name: str, message: str) -> Tuple[str, str]:
    chat_operators = get_chat_settings_doc().chat_operators or []
    profile_doc = frappe.get_doc(
        {
            "doctype": "Chat Profile",
            "email": email,
            "guest_name": full_name,
        }
    ).insert(ignore_permissions=True)
    new_room = frappe.get_doc(
        {
            "doctype": "Chat Room",
            "guest": email,
            "room_name": full_name,
            "members": "Guest",
            "type": "Guest",
            "users": chat_operators,
        }
    ).insert(ignore_permissions=True)
    room = new_room.name

    profile = {
        "room_name": full_name,
        "last_message": message,
        "last_date": new_room.modified,
        "room": room,
        "is_read": 0,
        "room_type": "Guest",
        "members": ", ".join(new_room.get_members()),
        "guest_email": email,
        "unread_count": 1,
        "caller_id": (frappe.db.get_value("Chat Profile", email, "phone") or "").strip(),
        "peer_last_seen": last_seen_iso_for_email(email),
    }

    for operator in chat_operators:
        op_user = getattr(operator, "user", None) or operator
        if not op_user:
            continue
        frappe.publish_realtime(
            event="new_room_creation",
            message=profile,
            after_commit=True,
            user=op_user,
        )

    return room, profile_doc.token


@frappe.whitelist(allow_guest=True)
@validate_room_kwargs
def get_guest_room(*, email: str, full_name: str, message: str) -> Dict[str, str]:
    """Validate and setup profile & room for the guest user

    Args:
        email (str): Email of guest.
        full_name (str): Full name of guest.
        message (str): Message to be dropped.
    """
    if not frappe.db.exists("Chat Profile", email):
        room, token = generate_guest_room(email, full_name, message)

    else:
        room = frappe.db.get_value("Chat Room", {"guest": email}, "name")
        token = frappe.db.get_value("Chat Profile", email, "token")

    room_doc = frappe.get_cached_doc("Chat Room", room)
    members_joined = ", ".join(room_doc.get_members())
    peer = peer_last_seen_iso_for_room_row(
        {
            "type": "Guest",
            "members": members_joined,
            "guest_email": email,
        },
        email,
    )
    caller_id = (frappe.db.get_value("Chat Profile", email, "phone") or "").strip()

    return {
        "guest_name": "Guest",
        "room_type": "Guest",
        "email": email,
        "room_name": full_name,
        "message": message,
        "room": room,
        "token": token,
        "members": members_joined,
        "guest_email": email,
        "peer_last_seen": peer,
        "caller_id": caller_id,
    }
