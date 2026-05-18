import frappe
from frappe import _
from frappe.utils import cint
from chat.api.room import _participant_email
from chat.utils import get_admin_name, get_chat_settings, get_user_settings, validate_token
from chat.utils.presence import peer_last_seen_iso_for_room_row


@frappe.whitelist(allow_guest=True)
def settings(token):
    """Fetch and return the settings for a chat session

    Args:
        token (str): Guest token.

    """
    config = {
        'socketio_port': frappe.conf.socketio_port,
        'user_email': frappe.session.user,
        'is_admin': True if 'user_type' in frappe.session.data else False,
        'guest_title': ''.join(frappe.get_hooks('guest_title')),
    }

    config = {**config, **get_chat_settings()}

    if config['is_admin']:
        config['user'] = get_admin_name(config['user_email'])
        config['user_settings'] = get_user_settings()
    else:
        config['user'] = 'Guest'
        token_verify = validate_token(token)
        if token_verify[0] is True:
            config['room'] = token_verify[1]['room']
            config['user_email'] = token_verify[1]['email']
            config['guest_email'] = token_verify[1]['email']
            config['is_verified'] = True
            room_doc = frappe.get_cached_doc('Chat Room', token_verify[1]['room'])
            config['room_type'] = room_doc.type
            if room_doc.type == 'Guest':
                config['room_members'] = ', '.join(room_doc.get_members())
            else:
                config['room_members'] = room_doc.members or ''
            config['caller_id'] = (
                frappe.db.get_value('Chat Profile', token_verify[1]['email'], 'phone') or ''
            ).strip()
            guest_pk = room_doc.guest
            guest_row_email = ''
            if guest_pk:
                guest_row_email = (
                    frappe.db.get_value('Chat Profile', guest_pk, 'email') or guest_pk or ''
                ).strip()
            room_peer = {
                'type': room_doc.type,
                'members': config['room_members'],
                'guest_email': guest_row_email,
            }
            if room_doc.type == 'Direct':
                parts = [p.strip() for p in (room_doc.members or '').split(',') if p.strip()]
                viewer = token_verify[1]['email']
                if len(parts) >= 2:
                    em_a = _participant_email(parts[0]) or parts[0]
                    em_b = _participant_email(parts[1]) or parts[1]
                    room_peer['opposite_person_email'] = (
                        em_b if em_a.lower() == viewer.lower() else em_a
                    )
                    config['opposite_person_email'] = room_peer['opposite_person_email']
            config['peer_last_seen'] = peer_last_seen_iso_for_room_row(
                room_peer, token_verify[1]['email']
            )
        else:
            config['is_verified'] = False

    return config


@frappe.whitelist()
def user_settings(settings):
    data = frappe.parse_json(settings) if isinstance(settings, str) else settings
    if not isinstance(data, dict):
        frappe.throw(_("Invalid settings payload"))
    enable_notifications = cint(data.get('enable_notifications', 1))
    enable_message_tone = cint(data.get('enable_message_tone', 1))

    if not frappe.db.exists('Chat User Settings', frappe.session.user):
        frappe.get_doc({
            'doctype': 'Chat User Settings',
            'user': frappe.session.user,
            'enable_notifications': enable_notifications,
            'enable_message_tone': enable_message_tone,
        }).insert()
    else:
        settings_doc = frappe.get_doc(
            'Chat User Settings', frappe.session.user)

        settings_doc.enable_notifications = enable_notifications
        settings_doc.enable_message_tone = enable_message_tone

        settings_doc.save()
