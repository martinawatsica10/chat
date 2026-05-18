import frappe
from frappe import _
from frappe.utils import has_common, cint
import datetime


def time_in_range(start, end, current):
    """Check if current time is between start and end time"""
    return start <= current <= end


def validate_token(token: str):
    """Validate the guest token

    Args:
        token (str): Guest token

    Returns:
        list: A list specifying whether token is valid and necessary info.
    """
    if not token or not isinstance(token, str):
        return [False, {}]
    

    guest_user = frappe.get_doc('Chat Profile', {"token": token})

    if guest_user.ip_address != frappe.local.request_ip:
        return [False, {}]

    room = frappe.db.get_value(
        'Chat Room', {'guest': guest_user.email}, ['name'])

    guest_details = {
        'email': guest_user.email,
        'room': room,
    }
    return [True, guest_details]


def room_read_markers(raw) -> set:
    """Tokens stored on Chat Room `is_read` (comma-separated)."""
    if not raw:
        return set()
    if not isinstance(raw, str):
        raw = str(raw)
    return {x.strip() for x in raw.split(",") if x.strip()}


def user_has_marked_room_read(room_is_read_val, participant_email: str) -> bool:
    """True if this participant has been recorded as having read the room.

    Historically ``is_read`` stored ``frappe.session.user`` (e.g. Administrator) while
    ``room.get`` compared the user's **email**, so rooms never appeared read.
    """
    markers = room_read_markers(room_is_read_val)
    if not markers or not participant_email:
        return False
    em = participant_email.strip()
    if em in markers:
        return True
    username = frappe.db.get_value("User", {"email": em}, "name")
    if username and username in markers:
        return True
    return False


def append_room_read_marker(existing: str, session_user: str) -> str:
    """Append the current user's read token (prefer email) to ``is_read`` text."""
    markers = [x.strip() for x in (existing or "").split(",") if x.strip()]
    seen = set(markers)
    if session_user == "Guest":
        token = "Guest"
    else:
        token = frappe.db.get_value("User", session_user, "email")
        if not token:
            token = session_user
    token = (token or "").strip()
    if not token or token in seen:
        return (existing or "") if existing else ""
    markers.append(token)
    return ", ".join(markers) + ", "


def get_admin_name(user_key):
    """Get the admin name for specified user key"""
    full_name = frappe.db.get_value('User', user_key, 'full_name')
    return full_name


def update_room(room, last_message=None, is_read=0, update_modified=True):
    """Update the value of chat room doctype with latest real time values

    Args:
        room (str): [description]
        last_message (str, optional): Last message of a room. Defaults to None.
        is_read (int, optional): Whether last message is read or not. Defaults to 0.
        update_modified (bool, optional): Whether to update or not. Defaults to True.
    """
    new_values = {
        'is_read': is_read,
    }
    if last_message:
        new_values['last_message'] = last_message

    if is_read == 1:
        is_read_members = frappe.db.get_value(
            'Chat Room', room, 'is_read') or ''
        new_values['is_read'] = append_room_read_marker(is_read_members, frappe.session.user)
    else:
        new_values['is_read'] = ''

    frappe.db.set_value('Chat Room', room, new_values,
                        update_modified=update_modified)


def get_chat_settings_doc():
    """Load Chat Settings single; create with defaults if missing (avoids API 404)."""
    try:
        return frappe.get_cached_doc("Chat Settings")
    except frappe.DoesNotExistError:
        doc = frappe.new_doc("Chat Settings")
        doc.enable_chat = 1
        doc.insert(ignore_permissions=True)
        frappe.db.commit()
        frappe.clear_document_cache("Chat Settings", "Chat Settings")
        return frappe.get_cached_doc("Chat Settings")


def get_chat_settings():
    """Get the chat settings
    Returns:
        dict: Dictionary containing chat settings.
    """
    chat_settings = get_chat_settings_doc()
    user_roles = frappe.get_roles()

    allowed_roles = [u.role for u in chat_settings.allowed_roles]
    allowed_roles.extend(['System Manager', 'Administrator'])

    disabled = {'enable_chat': False}
    if not cint(chat_settings.enable_chat):
        return disabled

    if chat_settings.start_time and chat_settings.end_time:
        start_time = datetime.time.fromisoformat(chat_settings.start_time)
        end_time = datetime.time.fromisoformat(chat_settings.end_time)
        current_time = datetime.datetime.now().time()

        chat_status = 'Online' if time_in_range(
            start_time, end_time, current_time) else 'Offline'
    else:
        chat_status = 'Online'

    if frappe.session.user == 'Guest':
        return {'enable_chat': True, 'chat_status': chat_status}

    if not has_common(allowed_roles, user_roles):
        return disabled

    return {'enable_chat': True, 'chat_status': chat_status}


def allow_guest_to_upload():
    """Allow guest to upload files
    """
    system_settings = frappe.get_doc('System Settings')
    system_settings.allow_guests_to_upload_files = 1
    system_settings.save()


def get_full_name(email, only_first=False):
    """Get full name from email

    Args:
        email (str): Email of user
        only_first (bool, optional): Whether to fetch only first name. Defaults to False.

    Returns:
        str: Full Name
    """
    field = 'first_name' if only_first else 'full_name'
    return frappe.db.get_value(
        'User', email, field)


def get_user_settings():
    """Get the user settings

    Returns:
        dict: user settings
    """
    if frappe.db.exists('Chat User Settings', frappe.session.user):
        user_doc = frappe.db.get_value('Chat User Settings', frappe.session.user, [
            'enable_message_tone', 'enable_notifications'], as_dict=1)
    else:
        user_doc = {
            'enable_message_tone': 1,
            'enable_notifications': 1
        }

    return user_doc


def get_room_detail(room):
    """Get a room's details

    Args:
        room (str): Room's name

    Returns:
        dict: Room's details
    """
    room_detail = frappe.db.get_value(
        'Chat Room', room, ['members', 'type', 'guest'], as_dict=True)
    return room_detail


def is_user_allowed_in_room(room, email, user=None):
    """Check if user is allowed in rooms

    Args:
        room (str): Room's name_case
        email (str): User's email
        user (str, optional): User's name. Defaults to None.

    Returns:
        bool: Whether user is allowed or not
    """
    if user == 'Guest' and frappe.session.user != user:
        return False

    room_detail = get_room_detail(room)
    if frappe.session.user == "Guest" and room_detail and room_detail.guest != email:
        return False

    if frappe.session.user != "Guest" and room_detail and room_detail.type != 'Guest' and email not in room_detail.members:
        return False

    return True


class NotAuthorizedError(Exception):
    pass


def raise_not_authorized_error():
    frappe.throw(
        msg='You are not authorized to access read/write this resource.',
        title='Error',
        exc=NotAuthorizedError
    )
