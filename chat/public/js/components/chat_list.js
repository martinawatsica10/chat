import ChatRoom from './chat_room';
import ChatAddRoom from './chat_add_room';
import ChatUserSettings from './chat_user_settings';
import {
  get_rooms,
  mark_message_read,
  play_chat_sound,
  maybe_desktop_chat_notification,
  request_chat_notification_permission,
  render_chat_navbar_badge,
  adjust_chat_notification_delta,
  get_time,
  chat_image_url_from_content,
  update_desk_chat_toolbar_preview,
  refreshDeskChatToolbarPreviewFromChatList,
} from './chat_utils';

export default class ChatList {
  constructor(opts) {
    this.$wrapper = opts.$wrapper;
    this.user = opts.user;
    this.user_email = opts.user_email;
    this.is_admin = opts.is_admin;
    this.setup();
  }

  setup() {
    this.$chat_list = $(document.createElement('div'));
    this.$chat_list.addClass('chat-list');
    this.setup_header();
    this.setup_search();
    this.fetch_and_setup_rooms();
    this.setup_socketio();
  }

  setup_header() {
    const chat_list_header_html = `
			<div class='chat-list-header'>
				<h3>${__('Chats')}</h3>
        <div class='chat-list-icons'>
          <div class='add-room' 
            title='Create Private Room'>
            ${frappe.utils.icon('users', 'md')}
          </div>
          <div class='user-settings' 
          title='Settings'>
          ${frappe.utils.icon('setting-gear', 'md')}
          </div>
        </div>
			</div>
		`;
    this.$chat_list.append(chat_list_header_html);
  }

  setup_search() {
    const chat_list_search_html = `
		<div class='chat-search'>
			<div class='input-group'>
				<input class='form-control chat-search-box'
				type='search' 
				placeholder='${__('Search conversation')}'
				>	
				<span class='search-icon'>
					${frappe.utils.icon('search', 'sm')}
				</span>
			</div>
		</div>
		`;
    this.$chat_list.append(chat_list_search_html);
  }

  async fetch_and_setup_rooms() {
    try {
      const res = await get_rooms(this.user_email);
      this.rooms = res;
      if (this.$chat_rooms_container?.length) {
        this.$chat_rooms_container.remove();
      }
      this.setup_rooms();
      this.render_messages();
    } catch (error) {
      frappe.msgprint({
        title: __('Error'),
        message: __('Something went wrong. Please refresh and try again.'),
      });
    }
  }

  setup_rooms() {
    this.$chat_rooms_container = $(document.createElement('div'));
    this.$chat_rooms_container.addClass('chat-rooms-container');
    this.chat_rooms = [];

    let unread_total = 0;
    this.rooms.forEach((element) => {
      unread_total += parseInt(element.unread_count, 10) || 0;
      let profile = {
        user: this.user,
        user_email: this.user_email,
        last_message: element.last_message,
        last_date: element.modified,
        is_admin: this.is_admin,
        room: element.name,
        is_read: element.is_read,
        room_name: element.room_name,
        room_type: element.type,
        opposite_person_email: element.opposite_person_email,
        members: element.members,
        guest_email: element.guest_email,
        unread_count: parseInt(element.unread_count, 10) || 0,
        caller_id: element.caller_id || '',
        peer_last_seen: element.peer_last_seen || null,
        last_room_activity: element.modified || null,
      };

      this.chat_rooms.push([
        profile.room,
        new ChatRoom({
          $wrapper: this.$wrapper,
          $chat_rooms_container: this.$chat_rooms_container,
          chat_list: this,
          element: profile,
        }),
      ]);
    });
    render_chat_navbar_badge(unread_total);
    this.$chat_list.append(this.$chat_rooms_container);
    refreshDeskChatToolbarPreviewFromChatList(this);
  }

  filter_rooms(query) {
    this.chat_rooms.forEach((room) => {
      const txt = room[1].profile.room_name.toLowerCase();
      if (txt.includes(query)) {
        room[1].$chat_room.show();
      } else {
        room[1].$chat_room.hide();
      }
    });
  }

  /** @deprecated Use {@link filter_rooms} (typo alias). */
  fitler_rooms(query) {
    this.filter_rooms(query);
  }

  create_new_room(profile) {
    if (typeof profile.unread_count === 'undefined') {
      profile.unread_count = 0;
    }
    if (typeof profile.caller_id === 'undefined') {
      profile.caller_id = '';
    }
    if (!profile.last_room_activity && profile.last_date) {
      profile.last_room_activity = profile.last_date;
    }
    if (typeof profile.last_room_activity === 'undefined') {
      profile.last_room_activity = null;
    }
    if (typeof profile.peer_last_seen === 'undefined') {
      profile.peer_last_seen = null;
    }
    const add = parseInt(profile.unread_count, 10) || 0;
    this.chat_rooms.unshift([
      profile.room,
      new ChatRoom({
        $wrapper: this.$wrapper,
        $chat_rooms_container: this.$chat_rooms_container,
        chat_list: this,
        element: profile,
      }),
    ]);
    this.chat_rooms[0][1].render('prepend');
    if (add > 0) {
      adjust_chat_notification_delta(add);
    }
  }

  setup_events() {
    const me = this;
    this.$chat_list.off('.chatlist');
    this.$chat_list.on('input.chatlist', '.chat-search-box', function () {
      me.filter_rooms($(this).val().toLowerCase());
    });
    this.$chat_list.on('click.chatlist', '.add-room', function () {
      if (typeof me.chat_add_room_modal === 'undefined') {
        me.chat_add_room_modal = new ChatAddRoom({
          user: me.user,
          user_email: me.user_email,
        });
      }
      me.chat_add_room_modal.show();
    });
    this.$chat_list.on('click.chatlist', '.user-settings', function () {
      if (typeof me.chat_user_settings === 'undefined') {
        me.chat_user_settings = new ChatUserSettings();
      }
      me.chat_user_settings.show();
    });
  }

  render_messages() {
    this.$chat_rooms_container.empty();
    for (const element of this.chat_rooms) {
      element[1].render('append');
    }
  }

  render() {
    this.$wrapper.html(this.$chat_list);
    this.setup_events();
    refreshDeskChatToolbarPreviewFromChatList(this);
    if (!this._chat_notification_permission_asked) {
      this._chat_notification_permission_asked = true;
      request_chat_notification_permission();
    }
  }

  move_room_to_top(chat_room_item) {
    this.chat_rooms = [
      chat_room_item,
      ...this.chat_rooms.filter((item) => item !== chat_room_item),
    ];
  }

  setup_socketio() {
    const me = this;
    frappe.realtime.on('latest_chat_updates', function (res) {
      const chat_room_item = me.chat_rooms.find(
        (element) => element[0] === res.room
      );

      if (typeof chat_room_item === 'undefined') {
        return;
      }

      const rawContent = res.content != null ? String(res.content) : '';
      const listVisible = $('.chat-list').length > 0;
      const spaceOpen = $('.chat-space').length > 0;
      const active = frappe.Chat && frappe.Chat._active_chat_space;

      if (
        !$('.chat-element').is(':visible') &&
        frappe.Chat?.settings?.user?.enable_notifications === 1
      ) {
        play_chat_sound('chat-notification');
      }

      const preview =
        rawContent.length > 24 ? rawContent.substring(0, 24) + '...' : rawContent;

      maybe_desktop_chat_notification(
        res.user || __('Chat'),
        rawContent.length > 120 ? `${rawContent.substring(0, 120)}…` : rawContent,
        { room: res.room }
      );

      chat_room_item[1].profile.last_room_activity = res.creation || new Date().toISOString();
      chat_room_item[1].set_last_message(preview || '', res.creation);

      const imgUrl = chat_image_url_from_content(rawContent);
      if (imgUrl) {
        update_desk_chat_toolbar_preview(imgUrl);
      }

      if (listVisible) {
        chat_room_item[1].set_as_unread();
        chat_room_item[1].move_to_top();
        me.move_room_to_top(chat_room_item);
        return;
      }

      if (
        spaceOpen &&
        active &&
        active.profile &&
        active.profile.room === res.room
      ) {
        active.receive_message(res, get_time(res.creation));
        return;
      }

      if (spaceOpen) {
        chat_room_item[1].set_as_unread();
        chat_room_item[1].move_to_top();
        me.move_room_to_top(chat_room_item);
      }
    });

    frappe.realtime.on('new_room_creation', function (res) {
      if (
        !$('.chat-element').is(':visible') &&
        frappe.Chat?.settings?.user?.enable_notifications === 1
      ) {
        play_chat_sound('chat-notification');
      }

      maybe_desktop_chat_notification(
        res.room_name || __('Chat'),
        res.last_message
          ? res.last_message.length > 120
            ? `${res.last_message.substring(0, 120)}…`
            : res.last_message
          : __('New conversation'),
        { room: res.room }
      );

      res.user = me.user;
      res.is_admin = me.is_admin;
      res.user_email = me.user_email;
      me.create_new_room(res);
    });

    frappe.realtime.on('private_room_creation', function (res) {
      if (
        !$('.chat-element').is(':visible') &&
        frappe.Chat?.settings?.user?.enable_notifications === 1
      ) {
        play_chat_sound('chat-notification');
      }

      const meEmail = (me.user_email || '').trim().toLowerCase();
      const room_members = (res.members || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!room_members.some((e) => e.toLowerCase() === meEmail)) {
        return;
      }

      if (res.room_type === 'Direct') {
        res.room_name =
          res.member_names[0]['email'] == me.user_email
            ? res.member_names[1]['name']
            : res.member_names[0]['name'];

        res.opposite_person_email =
          res.member_names[0]['email'] == me.user_email
            ? res.member_names[1]['email']
            : res.member_names[0]['email'];
      }

      res.user = me.user;
      res.is_admin = me.is_admin;
      res.user_email = me.user_email;
      maybe_desktop_chat_notification(
        res.room_name || __('Chat'),
        res.room_type === 'Direct'
          ? __('New direct message')
          : __('New group chat'),
        { room: res.room }
      );
      me.create_new_room(res);
    });
  }
}
