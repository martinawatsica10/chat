"""Per-user read cursor for Chat Message unread counts."""

import frappe


def _norm_email(email: str | None) -> str:
    return (email or "").strip()


def ensure_room_read_state(room: str, user_email: str) -> None:
    """If no row exists, create one with last_read_at=now (clean first-time / upgrade)."""
    user_email = _norm_email(user_email)
    if not room or not user_email:
        return
    exists = frappe.db.sql(
        """select name from `tabChat User Room Read` where room=%s and user_email=%s limit 1""",
        (room, user_email),
    )
    if exists:
        return
    frappe.get_doc(
        {
            "doctype": "Chat User Room Read",
            "room": room,
            "user_email": user_email,
            "last_read_at": frappe.utils.now(),
        }
    ).insert(ignore_permissions=True)


def mark_room_read(room: str, user_email: str) -> None:
    """Mark all messages in room as read for this participant (server-side cursor)."""
    user_email = _norm_email(user_email)
    if not room or not user_email:
        return
    now = frappe.utils.now()
    rows = frappe.db.sql(
        """select name from `tabChat User Room Read` where room=%s and user_email=%s limit 1""",
        (room, user_email),
    )
    if rows:
        frappe.db.sql(
            """update `tabChat User Room Read` set last_read_at=%s where name=%s""",
            (now, rows[0][0]),
        )
    else:
        frappe.get_doc(
            {
                "doctype": "Chat User Room Read",
                "room": room,
                "user_email": user_email,
                "last_read_at": now,
            }
        ).insert(ignore_permissions=True)


def get_unread_count(room: str, user_email: str) -> int:
    """Count messages from others created after last_read_at."""
    user_email = _norm_email(user_email)
    if not room or not user_email:
        return 0
    rows = frappe.db.sql(
        """
        select last_read_at from `tabChat User Room Read`
        where room=%s and user_email=%s
        limit 1
        """,
        (room, user_email),
        as_dict=True,
    )
    if not rows or not rows[0].get("last_read_at"):
        return 0
    last = rows[0]["last_read_at"]
    return frappe.db.count(
        "Chat Message",
        {
            "room": room,
            "sender_email": ("!=", user_email),
            "creation": (">", last),
        },
    )
