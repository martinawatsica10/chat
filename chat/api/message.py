import frappe
from frappe import _
from chat.utils import update_room, is_user_allowed_in_room, raise_not_authorized_error
from chat.utils.presence import record_chat_activity_for_sender


def _email_key(addr: str | None) -> str:
    return (str(addr) if addr is not None else "").strip().lower()


def _dedupe_email_list(items: list) -> list:
    """Drop duplicate participants using case-insensitive comparison; preserve first spelling."""
    seen: set[str] = set()
    out: list[str] = []
    for x in items:
        if x is None:
            continue
        s = str(x).strip()
        if not s:
            continue
        k = _email_key(s)
        if k in seen:
            continue
        seen.add(k)
        out.append(s)
    return out


def _list_has_email(items: list, email: str) -> bool:
    want = _email_key(email)
    if not want:
        return False
    return any(_email_key(x) == want for x in items)


def _normalize_receipts(raw):
    if not raw:
        return {"delivered": [], "read": []}
    if isinstance(raw, str):
        try:
            raw = frappe.parse_json(raw)
        except Exception:
            raw = {}
    if not isinstance(raw, dict):
        return {"delivered": [], "read": []}
    data = {
        "delivered": _dedupe_email_list(list(raw.get("delivered") or [])),
        "read": _dedupe_email_list(list(raw.get("read") or [])),
    }
    return data


def _receipts_for_db(receipts: dict) -> str:
    """JSON columns require a string for frappe.db.set_value (dict is not escaped)."""
    return frappe.as_json(receipts, indent=None)


def _publish_to_room_members(room: str, event: str, message: dict, after_commit: bool = False):
    for chat_user in frappe.get_cached_doc("Chat Room", room).get_members():
        frappe.publish_realtime(
            event=event, message=message, user=chat_user, after_commit=after_commit
        )


@frappe.whitelist(allow_guest=True)
def send(content: str, user: str, room: str, email: str):
    """Send the message via socketio"""
    if not is_user_allowed_in_room(room, email, user):
        raise_not_authorized_error()

    new_message = frappe.get_doc(
        {
            "doctype": "Chat Message",
            "content": content,
            "sender": user,
            "room": room,
            "sender_email": email,
            "read_receipts": {"delivered": [], "read": []},
        }
    )
    new_message.insert(ignore_permissions=True)

    update_room(room=room, last_message=content)
    record_chat_activity_for_sender(user, email)

    receipts = _normalize_receipts(new_message.read_receipts)
    result = {
        "content": content,
        "user": user,
        "creation": new_message.creation,
        "room": room,
        "sender_email": email,
        "name": new_message.name,
        "read_receipts": receipts,
    }
    typing_data = {
        "room": room,
        "user": user,
        "is_typing": "false",
        "is_guest": "true" if user == "Guest" else "false",
    }
    typing_event = f"{room}:typing"

    for chat_user in frappe.get_cached_doc("Chat Room", room).get_members():
        frappe.publish_realtime(event=typing_event, user=chat_user, message=typing_data)
        frappe.publish_realtime(
            event=room, message=result, user=chat_user, after_commit=True
        )
        frappe.publish_realtime(
            event="latest_chat_updates",
            message=result,
            user=chat_user,
            after_commit=True,
        )

    return result


@frappe.whitelist(allow_guest=True)
def get_all(room: str, email: str):
    if not is_user_allowed_in_room(room, email):
        raise_not_authorized_error()

    rows = frappe.get_all(
        "Chat Message",
        filters={"room": room},
        fields=["name", "content", "sender", "creation", "sender_email", "read_receipts"],
        order_by="creation asc",
    )
    for row in rows:
        row["read_receipts"] = _normalize_receipts(row.get("read_receipts"))
    return rows


@frappe.whitelist(allow_guest=True)
def mark_as_read(room: str, email: str | None = None):
    """Mark room read for list UI (legacy flag + per-user message cursor)."""
    resolved = (email or "").strip()
    if not resolved and frappe.session.user != "Guest":
        resolved = frappe.db.get_value("User", frappe.session.user, "email") or ""
    if not resolved:
        return
    if not is_user_allowed_in_room(room, resolved):
        raise_not_authorized_error()

    from chat.utils.room_read_state import mark_room_read

    mark_room_read(room, resolved)
    frappe.enqueue(
        "chat.utils.update_room", room=room, is_read=1, update_modified=False
    )


@frappe.whitelist(allow_guest=True)
def update_receipt(message: str, room: str, email: str, level: str):
    """Mark a single message delivered or read for the current participant."""
    if level not in ("delivered", "read"):
        frappe.throw(_("Invalid receipt level"))
    if not is_user_allowed_in_room(room, email):
        raise_not_authorized_error()

    doc = frappe.db.get_value(
        "Chat Message",
        message,
        ["room", "sender_email", "read_receipts"],
        as_dict=True,
    )
    if not doc or doc.room != room:
        frappe.throw(_("Message not found"))
    if _email_key(doc.sender_email) == _email_key(email):
        return _normalize_receipts(doc.read_receipts)

    receipts = _normalize_receipts(doc.read_receipts)
    changed = False
    if level == "read":
        if not _list_has_email(receipts["read"], email):
            receipts["read"].append((email or "").strip())
            changed = True
        if not _list_has_email(receipts["delivered"], email):
            receipts["delivered"].append((email or "").strip())
            changed = True
    else:
        if not _list_has_email(receipts["delivered"], email):
            receipts["delivered"].append((email or "").strip())
            changed = True

    if changed:
        receipts = _normalize_receipts(receipts)
        frappe.db.set_value(
            "Chat Message",
            message,
            "read_receipts",
            _receipts_for_db(receipts),
            update_modified=False,
        )
        frappe.db.commit()
        payload = {"name": message, "read_receipts": receipts}
        _publish_to_room_members(room, f"{room}:receipt", payload, after_commit=False)

    return receipts


@frappe.whitelist(allow_guest=True)
def sync_message_read_state(room: str, email: str):
    """When opening a thread, mark all peer messages as delivered+read for this user and broadcast."""
    if not is_user_allowed_in_room(room, email):
        raise_not_authorized_error()

    updates = []
    rows = frappe.get_all(
        "Chat Message",
        filters={"room": room, "sender_email": ("!=", email)},
        fields=["name", "read_receipts"],
    )
    for row in rows:
        receipts = _normalize_receipts(row.read_receipts)
        changed = False
        if not _list_has_email(receipts["delivered"], email):
            receipts["delivered"].append((email or "").strip())
            changed = True
        if not _list_has_email(receipts["read"], email):
            receipts["read"].append((email or "").strip())
            changed = True
        if changed:
            receipts = _normalize_receipts(receipts)
            frappe.db.set_value(
                "Chat Message",
                row.name,
                "read_receipts",
                _receipts_for_db(receipts),
                update_modified=False,
            )
            updates.append({"name": row.name, "read_receipts": receipts})

    if updates:
        frappe.db.commit()
        _publish_to_room_members(
            room,
            f"{room}:receipt_bulk",
            {"updates": updates},
            after_commit=False,
        )

    return {"ok": True, "count": len(updates)}


@frappe.whitelist(allow_guest=True)
def set_typing(room: str, user: str, is_typing: bool, is_guest: bool):
    result = {"room": room, "user": user, "is_typing": is_typing, "is_guest": is_guest}
    event = f"{room}:typing"

    for chat_user in frappe.get_cached_doc("Chat Room", room).get_members():
        frappe.publish_realtime(event=event, user=chat_user, message=result)
