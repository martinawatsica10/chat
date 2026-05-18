import moment from 'moment';

function get_time(time) {
  let current_time;
  if (time) {
    current_time = moment(time);
  } else {
    current_time = moment();
  }
  return current_time.format('h:mm A');
}

function get_date_from_now(dateObj, type) {
  const sameDay = type === 'space' ? '[Today]' : 'h:mm A';
  const elseDay = type === 'space' ? 'MMM D, YYYY' : 'DD/MM/YYYY';
  const result = moment(dateObj).calendar(null, {
    sameDay: sameDay,
    lastDay: '[Yesterday]',
    lastWeek: elseDay,
    sameElse: elseDay,
  });
  return result;
}

function is_date_change(dateObj, prevObj) {
  const curDate = moment(dateObj).format('DD/MM/YYYY');
  const prevDate = moment(prevObj).format('DD/MM/YYYY');
  return curDate !== prevDate;
}

function scroll_to_bottom($element) {
  if (!$element?.length || !$element[0]) {
    return;
  }
  $element.animate(
    {
      scrollTop: $element[0].scrollHeight,
    },
    300
  );
}

function is_image(filename) {
  const allowedExtensions = /(\.jpg|\.jpeg|\.png|\.gif|\.webp)$/i;
  if (!allowedExtensions.exec(filename)) {
    return false;
  }
  return true;
}

/** Public URL for an image attachment message, or null. */
function chat_image_url_from_content(content) {
  if (content == null || typeof content !== 'string') {
    return null;
  }
  if (!content.startsWith('/files/')) {
    return null;
  }
  const n = content.lastIndexOf('/');
  const file_name = content.substring(n + 1) || '';
  if (!file_name || file_name === 'undefined') {
    return null;
  }
  if (!is_image(file_name)) {
    return null;
  }
  return content;
}

function update_desk_chat_toolbar_preview(url) {
  const $anchor = $('.chat-toolbar-chat-anchor');
  const $img = $('.chat-toolbar-preview-img');
  const $fb = $('.chat-toolbar-icon-fallback');
  if (!$anchor.length || !$img.length || !$fb.length) {
    return;
  }
  if (url) {
    $img.attr('src', url).removeAttr('hidden').show();
    $fb.hide();
    $anchor.addClass('has-preview');
  } else {
    $img.removeAttr('src').attr('hidden', true).hide();
    $fb.show();
    $anchor.removeClass('has-preview');
  }
}

function refreshDeskChatToolbarPreviewFromMessages(messages_list) {
  if (!messages_list?.length) {
    update_desk_chat_toolbar_preview(null);
    return;
  }
  for (let i = messages_list.length - 1; i >= 0; i--) {
    const u = chat_image_url_from_content(messages_list[i]?.content);
    if (u) {
      update_desk_chat_toolbar_preview(u);
      return;
    }
  }
  update_desk_chat_toolbar_preview(null);
}

function refreshDeskChatToolbarPreviewFromChatList(chatListInstance) {
  if (!chatListInstance?.chat_rooms?.length) {
    update_desk_chat_toolbar_preview(null);
    return;
  }
  for (const [, room] of chatListInstance.chat_rooms) {
    const u = chat_image_url_from_content(room.profile?.last_message);
    if (u) {
      update_desk_chat_toolbar_preview(u);
      return;
    }
  }
  update_desk_chat_toolbar_preview(null);
}

async function get_rooms(email) {
  const res = await frappe.call({
    type: 'GET',
    method: 'chat.api.room.get',
    args: {
      email: email,
    },
  });
  return await res.message;
}

async function get_messages(room, email) {
  const res = await frappe.call({
    method: 'chat.api.message.get_all',
    args: {
      room: room,
      email: email,
    },
  });
  return await res.message;
}

async function send_message(content, user, room, email) {
  const res = await frappe.call({
    method: 'chat.api.message.send',
    args: {
      content: content,
      user: user,
      room: room,
      email: email,
    },
  });
  return res.message;
}

function play_chat_sound(sound_key) {
  try {
    const ret = frappe.utils.play_sound(sound_key);
    if (ret && typeof ret.then === 'function') {
      ret.catch(() => {});
    }
  } catch (e) {
    /* Browsers may block autoplay until user gesture */
  }
}

async function update_message_receipt(message, room, email, level) {
  if (!message || !room || !email) {
    return;
  }
  try {
    await frappe.call({
      method: 'chat.api.message.update_receipt',
      args: { message, room, email, level },
    });
  } catch (e) {
    /* quiet */
  }
}

async function sync_message_read_state(room, email) {
  if (!room || !email) {
    return;
  }
  try {
    await frappe.call({
      method: 'chat.api.message.sync_message_read_state',
      args: { room, email },
    });
  } catch (e) {
    /* quiet */
  }
}

async function touch_last_seen(room, email) {
  try {
    await frappe.call({
      method: 'chat.api.presence.touch_last_seen',
      args: {
        room: room || '',
        email: email || '',
      },
    });
  } catch (e) {
    /* quiet */
  }
}

async function fetch_peer_last_seen(room, email) {
  if (!room || !email) {
    return null;
  }
  try {
    const res = await frappe.call({
      method: 'chat.api.presence.get_peer_last_seen',
      args: { room, email },
    });
    return res.message?.peer_last_seen ?? null;
  } catch (e) {
    return null;
  }
}

const LAST_SEEN_ONLINE_MINS = 5;

function format_last_seen_label(iso) {
  if (!iso) {
    return '';
  }
  const m = moment(iso);
  if (!m.isValid()) {
    return '';
  }
  if (moment().diff(m, 'minutes') < LAST_SEEN_ONLINE_MINS) {
    return __('Online');
  }
  return `${__('Last seen')} ${m.fromNow()}`;
}

function format_group_last_activity_label(iso) {
  if (!iso) {
    return '';
  }
  const m = moment(iso);
  if (!m.isValid()) {
    return '';
  }
  return `${__('Last activity')} ${m.fromNow()}`;
}

/**
 * @param {string} title
 * @param {string} body
 * @param {{ room?: string }} [opts] — when `room` is set, clicking the notification opens that thread.
 */
function maybe_desktop_chat_notification(title, body, opts = {}) {
  try {
    if (!frappe.Chat?.settings?.user || frappe.Chat.settings.user.enable_notifications !== 1) {
      return;
    }
    if (typeof Notification === 'undefined') {
      return;
    }
    const chatHidden = !$('.chat-element').is(':visible');
    if (!document.hidden && !chatHidden) {
      return;
    }
    if (Notification.permission !== 'granted') {
      return;
    }
    const room = (opts && opts.room) || '';
    const tag = room ? `frappe-chat-room-${room}` : 'frappe-chat';
    const n = new Notification(title, { body, tag });
    n.onclick = () => {
      window.focus();
      n.close();
      if (room && typeof frappe.Chat.open_room === 'function') {
        frappe.Chat.open_room(room);
      }
    };
    setTimeout(() => n.close(), 8000);
  } catch (e) {
    /* quiet */
  }
}

function request_chat_notification_permission() {
  try {
    if (
      typeof Notification === 'undefined' ||
      Notification.permission !== 'default' ||
      !frappe.Chat?.settings?.user
    ) {
      return;
    }
    if (frappe.Chat.settings.user.enable_notifications !== 1) {
      return;
    }
    Notification.requestPermission();
  } catch (e) {
    /* quiet */
  }
}

async function get_settings(token) {
  const res = await frappe.call({
    method: 'chat.api.config.settings',
    args: {
      token: token || '',
    },
  });
  return await res.message;
}

async function mark_message_read(room, email) {
  try {
    await frappe.call({
      method: 'chat.api.message.mark_as_read',
      args: {
        room: room,
        email: email || '',
      },
    });
  } catch (error) {
    /* best-effort; avoids toast spam while switching rooms */
  }
}


async function create_guest({ email, full_name, message }) {
  const res = await frappe.call({
    method: 'chat.api.user.get_guest_room',
    args: {
      email: email,
      full_name: full_name,
      message: message,
    },
  });
  return await res.message;
}

async function set_typing(room, user, is_typing, is_guest) {
  try {
    await frappe.call({
      method: 'chat.api.message.set_typing',
      args: {
        room: room,
        user: user,
        is_typing: is_typing,
        is_guest: is_guest,
      },
    });
  } catch (error) {
    /* typing indicator is non-critical */
  }
}

async function create_private_room(room_name, users, type) {
  return await frappe.call({
    method: 'chat.api.room.create_private',
    args: {
      room_name: room_name,
      users: users,
      type: type,
    },
  });
}

async function set_user_settings(settings) {
  await frappe.call({
    method: 'chat.api.config.user_settings',
    args: {
      settings: settings,
    },
  });
}

function get_avatar_html(room_type, user_email, room_name) {
  let avatar_html;
  if (room_type === 'Direct' && 'desk' in frappe) {
    avatar_html = frappe.avatar(user_email, 'avatar-medium');
  } else {
    avatar_html = frappe.get_avatar('avatar-medium', room_name);
  }
  return avatar_html;
}

function render_chat_navbar_badge(total) {
  const n = Math.max(0, parseInt(total, 10) || 0);
  if (frappe.Chat?.settings) {
    frappe.Chat.settings.unread_count = n;
  }
  const el = $('#chat-notification-count');
  if (!el.length) {
    return;
  }
  if (n > 99) {
    el.text('99+');
  } else if (n > 0) {
    el.text(String(n));
  } else {
    el.text('');
  }
}

function adjust_chat_notification_delta(delta) {
  const cur = frappe.Chat?.settings?.unread_count || 0;
  render_chat_navbar_badge(cur + delta);
}

function set_notification_count(type, amount = 1) {
  const amt = parseInt(amount, 10) || 1;
  const d = type === 'increment' ? amt : -amt;
  adjust_chat_notification_delta(d);
}

export {
  get_time,
  scroll_to_bottom,
  get_rooms,
  get_messages,
  get_settings,
  create_guest,
  send_message,
  get_date_from_now,
  is_date_change,
  mark_message_read,
  set_typing,
  is_image,
  chat_image_url_from_content,
  update_desk_chat_toolbar_preview,
  refreshDeskChatToolbarPreviewFromMessages,
  refreshDeskChatToolbarPreviewFromChatList,
  create_private_room,
  set_user_settings,
  get_avatar_html,
  set_notification_count,
  render_chat_navbar_badge,
  adjust_chat_notification_delta,
  play_chat_sound,
  update_message_receipt,
  sync_message_read_state,
  maybe_desktop_chat_notification,
  request_chat_notification_permission,
  touch_last_seen,
  fetch_peer_last_seen,
  format_last_seen_label,
  format_group_last_activity_label,
};
