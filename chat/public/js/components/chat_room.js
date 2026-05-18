import ChatSpace from './chat_space';
import {
  get_date_from_now,
  mark_message_read,
  get_time,
  get_avatar_html,
  adjust_chat_notification_delta,
} from './chat_utils';

export default class ChatRoom {
  constructor(opts) {
    this.$wrapper = opts.$wrapper;
    this.$chat_rooms_container = opts.$chat_rooms_container;
    this.chat_list = opts.chat_list;
    this.profile = opts.element;
    if (typeof this.profile.unread_count !== 'number') {
      this.profile.unread_count = parseInt(this.profile.unread_count, 10) || 0;
    }
    if (typeof this.profile.caller_id !== 'string') {
      this.profile.caller_id = this.profile.caller_id
        ? String(this.profile.caller_id)
        : '';
    }
    this.setup();
  }

  /** API may return 0/1; normalize so we match desk `cint` behavior. */
  _isRead() {
    const v = this.profile.is_read;
    if (v === true || v === 1) {
      return true;
    }
    const c =
      typeof window !== 'undefined' && typeof window.cint === 'function'
        ? window.cint(v)
        : parseInt(v, 10) || 0;
    return c === 1;
  }

  _previewMuted() {
    return (this.profile.unread_count || 0) === 0 && this._isRead();
  }

  _badgeLabel() {
    const n = this.profile.unread_count || 0;
    if (n < 1) {
      return '';
    }
    return n > 99 ? '99+' : String(n);
  }

  _refreshUnreadBadge() {
    const label = this._badgeLabel();
    const $b = this.$chat_room.find('.chat-unread-badge');
    if (!label) {
      $b.hide().text('').attr('aria-hidden', 'true').removeAttr('aria-label');
      return;
    }
    const aria = `${label} ${__('unread messages')}`;
    $b.text(label)
      .attr('title', __('Unread messages'))
      .attr('role', 'status')
      .attr('aria-live', 'polite')
      .attr('aria-label', aria)
      .removeAttr('aria-hidden')
      .show();
  }

  setup() {
    this.$chat_room = $(document.createElement('div'));
    this.$chat_room.addClass('chat-room');

    this.avatar_html = get_avatar_html(
      this.profile.room_type,
      this.profile.opposite_person_email,
      this.profile.room_name
    );

    let last_message = this.sanitize_last_message(this.profile.last_message);
    const caller = (this.profile.caller_id || '').trim();
    const caller_html = caller
      ? `<div class="chat-caller-id" title="${frappe.utils.escape_html(
          __('Caller ID')
        )}" aria-label="${frappe.utils.escape_html(__('Caller ID'))}: ${frappe.utils.escape_html(
          caller
        )}">${frappe.utils.icon('phone', 'xs', 'chat-caller-id__icon')}${frappe.utils.escape_html(
          caller
        )}</div>`
      : '';

    const info_html = `
			<div class='chat-profile-info'>
				<div class='chat-name'>
					<span class="chat-name-text">${__(this.profile.room_name)}</span>
					<span class="chat-unread-badge" style="display: none;" aria-hidden="true"></span>
				</div>
				${caller_html}
				<div style='color: ${
          this._previewMuted() ? 'var(--text-muted)' : 'var(--text-color)'
        }; font-weight: ${
      this._previewMuted() ? 'normal' : '600'
    }' class='last-message'>${__(last_message)}</div>
			</div>
		`; 
    const date_html = `
			<div class='chat-date'>
				${__(get_date_from_now(this.profile.last_date, 'room'))}
			</div>
		`;
    let inner_html = '';

    inner_html += this.avatar_html + info_html + date_html;

    this.$chat_room.html(inner_html);
    this._refreshUnreadBadge();
  }

  sanitize_last_message(message) {
    let sanitize_last_message = $('<div>').text(message).html();
    if (sanitize_last_message) {
      if (sanitize_last_message.length > 20) {
        sanitize_last_message = sanitize_last_message.substring(0, 20) + '...';
      }
    }
    return sanitize_last_message;
  }

  set_as_read() {
    const prev = this.profile.unread_count || 0;
    this.profile.is_read = 1;
    this.profile.unread_count = 0;
    this.$chat_room.find('.last-message').css({
      color: 'var(--text-muted)',
      fontWeight: 'normal',
    });
    this._refreshUnreadBadge();
    if (prev > 0) {
      adjust_chat_notification_delta(-prev);
    }
  }

  set_last_message(message, date) {
    const sanitized_message = this.sanitize_last_message(message);
    this.$chat_room.find('.last-message').html(__(sanitized_message));
    this.$chat_room.find('.chat-date').text(__(get_time(date)));
  }

  set_as_unread() {
    this.profile.unread_count = (this.profile.unread_count || 0) + 1;
    this.profile.is_read = 0;
    this.$chat_room.find('.last-message').css({
      color: 'var(--text-color)',
      fontWeight: '600',
    });
    this._refreshUnreadBadge();
    adjust_chat_notification_delta(1);
  }

  render(mode) {
    if (mode == 'append') {
      this.$chat_rooms_container.append(this.$chat_room);
    } else {
      this.$chat_rooms_container.prepend(this.$chat_room);
    }

    this.setup_events();
  }

  move_to_top() {
    $(this.$chat_room).prependTo(this.$chat_rooms_container);
  }

  setup_events() {
    this.$chat_room.off('click.chatroom').on('click.chatroom', () => {
      void this.open_chat_space();
    });
  }

  async open_chat_space() {
    if (typeof this.chat_space !== 'undefined') {
      this.chat_space.render();
      await this.chat_space.refresh_from_server();
    } else {
      this.chat_space = new ChatSpace({
        $wrapper: this.$wrapper,
        chat_list: this.chat_list,
        profile: this.profile,
      });
    }
    if ((this.profile.unread_count || 0) > 0 || !this._isRead()) {
      mark_message_read(this.profile.room, this.profile.user_email);
      this.set_as_read();
    }
  }
}
