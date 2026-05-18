import {
  get_time,
  scroll_to_bottom,
  get_messages,
  get_date_from_now,
  is_date_change,
  send_message,
  set_typing,
  is_image,
  get_avatar_html,
  play_chat_sound,
  update_message_receipt,
  sync_message_read_state,
  mark_message_read,
  touch_last_seen,
  fetch_peer_last_seen,
  format_last_seen_label,
  format_group_last_activity_label,
  chat_image_url_from_content,
  refreshDeskChatToolbarPreviewFromMessages,
  refreshDeskChatToolbarPreviewFromChatList,
  update_desk_chat_toolbar_preview,
} from './chat_utils';

export default class ChatSpace {
  constructor(opts) {
    this.chat_list = opts.chat_list;
    this.$wrapper = opts.$wrapper;
    this.profile = opts.profile;
    this.file = null;
    this.peer_emails = this.compute_peer_emails();
    this._boundRoom = (res) => this.receive_message(res, get_time(res.creation));
    this._boundTyping = (res) => this.get_typing_changes(res);
    this._boundReceipt = (payload) => this.on_receipt_update(payload);
    this._boundReceiptBulk = (payload) => this.on_receipt_bulk(payload);
    this.setup();
  }

  compute_peer_emails() {
    const me = (this.profile.user_email || '').trim().toLowerCase();
    const set = new Set();
    for (const e of (this.profile.members || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (!e.includes('@')) {
        continue;
      }
      if (e.toLowerCase() !== me) {
        set.add(e);
      }
    }
    if (
      this.profile.opposite_person_email &&
      this.profile.opposite_person_email.toLowerCase() !== me
    ) {
      set.add(this.profile.opposite_person_email.trim());
    }
    if (this.profile.guest_email && this.profile.guest_email.toLowerCase() !== me) {
      set.add(this.profile.guest_email.trim());
    }
    return [...set];
  }

  _norm_receipt_email(s) {
    return (s || '').trim().toLowerCase();
  }

  /** @param {Record<string, string[]|undefined>|null|undefined} read_receipts */
  delivery_state(read_receipts) {
    const peers = this.peer_emails;
    const r = read_receipts || { delivered: [], read: [] };
    const delivered = r.delivered || [];
    const read = r.read || [];
    const readLc = read.map((x) => this._norm_receipt_email(x));
    const deliveredLc = delivered.map((x) => this._norm_receipt_email(x));
    if (!peers.length) {
      return 'sent';
    }
    if (
      peers.every((e) => readLc.includes(this._norm_receipt_email(e)))
    ) {
      return 'read';
    }
    if (
      peers.every(
        (e) =>
          deliveredLc.includes(this._norm_receipt_email(e)) ||
          readLc.includes(this._norm_receipt_email(e))
      )
    ) {
      return 'delivered';
    }
    return 'sent';
  }

  receipt_status_html(read_receipts) {
    const state = this.delivery_state(read_receipts);
    const labels = {
      sent: __('Sent'),
      delivered: __('Delivered'),
      read: __('Read'),
    };
    const ticks = state === 'sent' ? '✓' : '✓✓';
    const title = labels[state] || '';
    return `<span class="chat-delivery-status chat-delivery-${state}" title="${frappe.utils.escape_html(
      title
    )}" aria-label="${frappe.utils.escape_html(title)}">${ticks}</span>`;
  }

  apply_receipt_ui($row, read_receipts) {
    const $st = $row.find('.chat-delivery-status');
    if (!$st.length) {
      return;
    }
    const state = this.delivery_state(read_receipts);
    const labels = {
      sent: __('Sent'),
      delivered: __('Delivered'),
      read: __('Read'),
    };
    $st.attr('class', `chat-delivery-status chat-delivery-${state}`);
    $st.attr('title', labels[state] || '');
    $st.attr('aria-label', labels[state] || '');
    $st.html(state === 'sent' ? '✓' : '✓✓');
  }

  on_receipt_update(payload) {
    if (!payload || !payload.name) {
      return;
    }
    const $row = this.find_message_row(payload.name);
    if ($row.length) {
      this.apply_receipt_ui($row, payload.read_receipts);
    }
  }

  on_receipt_bulk(payload) {
    if (!payload?.updates?.length) {
      return;
    }
    for (const u of payload.updates) {
      this.on_receipt_update(u);
    }
  }

  find_message_row(name) {
    if (!name || !this.$chat_space_container?.length) {
      return $();
    }
    return this.$chat_space_container.find('[data-message-name]').filter(function () {
      return $(this).attr('data-message-name') === name;
    });
  }

  setup() {
    this.$chat_space = $(document.createElement('div'));
    this.typing = false;
    this.$chat_space.addClass('chat-space');
    this._pending_room_messages = [];
    this._messages_ready = false;
    this._poll_timer = null;
    this._last_seen_label_text = '';
    this.setup_header();
    this.setup_socketio();
    void this.bootstrap_ui();
  }

  setup_header() {
    this.avatar_html = get_avatar_html(
      this.profile.room_type,
      this.profile.opposite_person_email,
      this.profile.room_name
    );
    const caller = (this.profile.caller_id || '').trim();
    const caller_block = caller
      ? `<div class="chat-header-caller-id">${frappe.utils.icon(
          'phone',
          'xs',
          'chat-header-caller-id__icon'
        )}<span>${frappe.utils.escape_html(caller)}</span></div>`
      : '';
    const header_html = `
			<div class='chat-header'>
				${
          this.profile.is_admin === true
            ? `<span class='chat-back-button' title='${__('Go Back')}' >
								${frappe.utils.icon('left')}
							</span>`
            : ``
        }
				${this.avatar_html}
				<div class='chat-profile-info'>
					<div class='chat-profile-name'>
					${frappe.utils.escape_html(String(this.profile.room_name || ''))}
					<div class='online-circle'></div>
					</div>
					${caller_block}
					<div class="chat-profile-meta">
						<div class='chat-profile-status'>${__('Typing...')}</div>
						<div class='chat-last-seen'></div>
					</div>
				</div>
			</div>
		`;
    this.$chat_space.append(header_html);
    this.$chat_space.find('.chat-profile-status').css('visibility', 'hidden');
  }

  _apply_peer_last_seen_label(iso) {
    const $last = this.$chat_space.find('.chat-last-seen');
    const $dot = this.$chat_space.find('.chat-profile-name .online-circle');
    if (this.profile.room_type === 'Group') {
      const act = this.profile.last_room_activity;
      const label = format_group_last_activity_label(act);
      this._last_seen_label_text = label;
      $dot.removeClass('is-offline');
      const typingVisible =
        this.$chat_space.find('.chat-profile-status').css('visibility') === 'visible';
      if (typingVisible) {
        return;
      }
      if (!label) {
        $last.hide().empty();
        return;
      }
      $last.text(label).show();
      return;
    }
    const label = format_last_seen_label(iso);
    this._last_seen_label_text = label;
    if (label === __('Online')) {
      $dot.removeClass('is-offline');
    } else {
      $dot.addClass('is-offline');
    }
    const typingVisible =
      this.$chat_space.find('.chat-profile-status').css('visibility') === 'visible';
    if (typingVisible) {
      return;
    }
    if (!label) {
      $last.hide().empty();
      return;
    }
    $last.text(label).show();
  }

  _restore_chat_subtitle_after_typing() {
    const $last = this.$chat_space.find('.chat-last-seen');
    if (!this._last_seen_label_text) {
      $last.hide().empty();
      return;
    }
    $last.text(this._last_seen_label_text).show();
  }

  async refresh_peer_last_seen_ui() {
    this._apply_peer_last_seen_label(this.profile.peer_last_seen);
    const fresh = await fetch_peer_last_seen(this.profile.room, this.profile.user_email);
    if (fresh) {
      this.profile.peer_last_seen = fresh;
      this._apply_peer_last_seen_label(fresh);
    }
  }

  async bootstrap_ui() {
    try {
      await this.load_messages_from_server();
      if (!this.$chat_actions?.length) {
        this.setup_actions();
      }
      this._messages_ready = true;
      this.render();
      this._flush_pending_room_messages();
      // Rare: first GET can race with DB commit right as the toast/socket fires.
      setTimeout(() => {
        void this.load_messages_from_server()
          .then(() => this._flush_pending_room_messages())
          .catch(() => {});
      }, 320);
    } catch (error) {
      frappe.msgprint({
        title: __('Error'),
        message: __('Something went wrong. Please refresh and try again.'),
      });
    }
  }

  async load_messages_from_server() {
    const res = await get_messages(
      this.profile.room,
      this.profile.user_email
    );
    this.setup_messages(res);
  }

  async refresh_from_server() {
    try {
      await this.load_messages_from_server();
      this._flush_pending_room_messages();
      if (this.$chat_space_container?.length && this.$chat_space_container[0]) {
        scroll_to_bottom(this.$chat_space_container);
      }
    } catch (e) {
      // quiet — user can retry by closing and reopening
    }
  }

  _flush_pending_room_messages() {
    if (!this.$chat_space_container?.length) {
      return;
    }
    const q = this._pending_room_messages.splice(0);
    for (const item of q) {
      this._append_incoming_message(item.res, item.time);
    }
  }

  setup_messages(messages_list) {
    if (this.$chat_space_container?.length) {
      this.$chat_space_container.remove();
    }
    this.$chat_space_container = $(document.createElement('div'));
    this.$chat_space_container.addClass('chat-space-container');

    this.make_messages_html(messages_list);

    this.$chat_space_container.html(this.message_html);
    refreshDeskChatToolbarPreviewFromMessages(messages_list);
    if (this.$chat_actions?.length) {
      this.$chat_actions.before(this.$chat_space_container);
    } else {
      this.$chat_space.append(this.$chat_space_container);
    }
  }

  /** When frappe.realtime disconnects (e.g. socket auth), poll until socket works again. */
  start_message_poll() {
    this.stop_message_poll();
    this._poll_timer = setInterval(() => {
      this.poll_new_messages();
    }, 3500);
  }

  stop_message_poll() {
    if (this._poll_timer) {
      clearInterval(this._poll_timer);
      this._poll_timer = null;
    }
  }

  async poll_new_messages() {
    if (!this.$chat_space_container?.length || !this.profile?.room) {
      return;
    }
    if (frappe.realtime?.socket?.connected) {
      return;
    }
    try {
      const list = await get_messages(this.profile.room, this.profile.user_email);
      if (!list?.length) {
        return;
      }
      if (!this.prevMessage || !this.prevMessage.creation) {
        this.prevMessage = list[list.length - 1];
        return;
      }
      for (const m of list) {
        if (this.prevMessage && m.creation <= this.prevMessage.creation) {
          continue;
        }
        this.prevMessage = m;
        this._append_incoming_message(m, get_time(m.creation));
      }
    } catch (e) {
      // quiet; next tick retries
    }
  }

  teardown() {
    this.stop_message_poll();
    this.destroy_socket_events();
    this._pending_room_messages = [];
    this._messages_ready = false;
    if (frappe.Chat._active_chat_space === this) {
      frappe.Chat._active_chat_space = null;
    }
  }

  make_messages_html(messages_list) {
    this.prevMessage = {};
    this.message_html = ``;
    if (this.profile.message) {
      messages_list.push(this.profile.message);
      send_message(
        this.profile.message.content,
        this.profile.user,
        this.profile.room,
        this.profile.user_email
      );
    }
    messages_list.forEach((element) => {
      const date_line_html = this.make_date_line_html(element.creation);
      this.message_html += date_line_html;

      let message_type = 'sender';

      if (element.sender_email === this.profile.user_email) {
        message_type = 'recipient';
      } else if (this.profile.room_type === 'Guest') {
        if (this.profile.is_admin === true && element.sender !== 'Guest') {
          message_type = 'recipient';
        }
      }
      const meta = {
        name: element.name,
        read_receipts: element.read_receipts,
        sender_email: element.sender_email,
      };
      this.message_html += this.make_message(
        element.content,
        get_time(element.creation),
        message_type,
        element.sender,
        meta
      ).prop('outerHTML');

      this.prevMessage = element;
    });
  }

  make_date_line_html(dateObj) {
    let result = `
			<div class='date-line'>
				<span>
					${__(get_date_from_now(dateObj, 'space'))}
				</span>
			</div>
		`;
    if ($.isEmptyObject(this.prevMessage)) {
      return result;
    } else if (is_date_change(dateObj, this.prevMessage.creation)) {
      return result;
    } else {
      return '';
    }
  }

  setup_actions() {
    this.$chat_actions = $(document.createElement('div'));
    this.$chat_actions.addClass('chat-space-actions');
    const chat_actions_html = `
			<span class='open-attach-items'>
				${frappe.utils.icon('attachment', 'lg')}
			</span>
			<input type='file' id='chat-file-uploader' 
				accept='image/*, application/pdf, .doc, .docx'
				style='display: none;'
			>
			<input class='form-control type-message' 
				type='search' 
				placeholder='${__('Type message')}'
			>
			<div>
				<span class='message-send-button'>
					<svg xmlns="http://www.w3.org/2000/svg" width="1.1rem" height="1.1rem" viewBox="0 0 24 24">
						<path d="M24 0l-6 22-8.129-7.239 7.802-8.234-10.458 7.227-7.215-1.754 24-12zm-15 16.668v7.332l3.258-4.431-3.258-2.901z"/>
					</svg>
				</span>
			</div>
		`;
    this.$chat_actions.html(chat_actions_html);
    this.$chat_space.append(this.$chat_actions);
  }

  async handle_upload_file(file) {
    const $input = this.$chat_space.find('#chat-file-uploader');
    try {
      const dataurl = await frappe.dom.file_to_base64(file.file_obj);
      file.dataurl = dataurl;
      file.name = file.file_obj.name;
      await this.upload_file(file);
    } catch (e) {
      frappe.msgprint({
        title: __('Error'),
        message:
          (typeof e === 'string' ? e : e?.message) ||
          __('File upload failed. Please try again.'),
      });
    } finally {
      if ($input.length) {
        $input.val('');
      }
    }
  }

  upload_file(file) {
    const me = this;
    return new Promise((resolve, reject) => {
      let xhr = new XMLHttpRequest();

      xhr.addEventListener('error', () => {
        reject(new Error(__('Network error')));
      });
      xhr.onreadystatechange = () => {
        if (xhr.readyState != XMLHttpRequest.DONE) {
          return;
        }
        if (xhr.status != 200) {
          let msg = __('File upload failed.');
          try {
            const error = JSON.parse(xhr.responseText);
            const raw = error._server_messages && JSON.parse(error._server_messages);
            if (raw && raw[0]) {
              const errorObj = JSON.parse(raw[0]);
              if (errorObj.message) {
                msg = __(errorObj.message);
              }
            }
          } catch (e) {
            /* keep generic */
          }
          reject(new Error(msg));
          return;
        }

        let file_doc = null;
        try {
          const r = JSON.parse(xhr.responseText);
          if (r.message && r.message.doctype == 'File') {
            file_doc = r.message;
          }
        } catch (e) {
          reject(new Error(__('Invalid server response')));
          return;
        }
        if (!file_doc || !file_doc.file_url) {
          reject(new Error(__('File upload failed.')));
          return;
        }
        void me.handle_send_message(file_doc.file_url);
        resolve();
      };

      xhr.open('POST', '/api/method/upload_file', true);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('X-Frappe-CSRF-Token', frappe.csrf_token);

      let form_data = new FormData();

      form_data.append('file', file.file_obj, file.name);
      form_data.append('is_private', +false);

      form_data.append('doctype', 'Chat Room');
      form_data.append('docname', this.profile.room);
      form_data.append('optimize', +true);
      xhr.send(form_data);
    });
  }

  setup_events() {
    const me = this;

    me.typing_timeout = () => {
      me.typing = false;
    };

    const $scope = this.$chat_space;

    $scope
      .find('.chat-back-button')
      .off('click.chatspace')
      .on('click.chatspace', function () {
        me.teardown();
        me.chat_list.render_messages();
        me.chat_list.render();
        refreshDeskChatToolbarPreviewFromChatList(me.chat_list);
      });

    $scope
      .find('.open-attach-items')
      .off('click.chatspace')
      .on('click.chatspace', function () {
        $scope.find('#chat-file-uploader').click();
      });

    $scope
      .find('#chat-file-uploader')
      .off('change.chatspace')
      .on('change.chatspace', function () {
        if (this.files.length > 0) {
          me.file = {};
          me.file.file_obj = this.files[0];
          me.handle_upload_file(me.file);
          me.file = null;
        }
      });

    $scope
      .find('.message-send-button')
      .off('click.chatspace')
      .on('click.chatspace', function () {
        void me.handle_send_message();
      });

    $scope
      .find('.type-message')
      .off('keydown.chatspace')
      .on('keydown.chatspace', function (e) {
        if (e.which == 13) {
          void me.handle_send_message();
        } else {
          if (me.typing === false) {
            me.typing = true;
            set_typing(
              me.profile.room,
              me.profile.user_email,
              me.typing,
              !me.profile.is_admin
            );
            me.timeout = setTimeout(me.typing_timeout, 3000);
          }
        }
      });
  }

  setup_socketio() {
    const room = this.profile.room;
    frappe.realtime.on(room, this._boundRoom);
    frappe.realtime.on(`${room}:typing`, this._boundTyping);
    frappe.realtime.on(`${room}:receipt`, this._boundReceipt);
    frappe.realtime.on(`${room}:receipt_bulk`, this._boundReceiptBulk);
  }

  destroy_socket_events() {
    const room = this.profile.room;
    frappe.realtime.off(room, this._boundRoom);
    frappe.realtime.off(`${room}:typing`, this._boundTyping);
    frappe.realtime.off(`${room}:receipt`, this._boundReceipt);
    frappe.realtime.off(`${room}:receipt_bulk`, this._boundReceiptBulk);
  }

  get_typing_changes(res) {
    if (res.user != this.profile.user_email) {
      const fromGuest =
        res.is_guest === true || res.is_guest === 'true';
      if (
        (this.profile.is_admin === true && fromGuest) ||
        this.profile.is_admin === false ||
        this.profile.room_type === 'Group' ||
        this.profile.room_type === 'Direct'
      ) {
        const typingOff = res.is_typing === false || res.is_typing === 'false';
        const $typing = this.$chat_space.find('.chat-profile-status');
        const $last = this.$chat_space.find('.chat-last-seen');
        if (typingOff) {
          $typing.css('visibility', 'hidden');
          this._restore_chat_subtitle_after_typing();
        } else {
          $typing.css('visibility', 'visible');
          $last.hide();
        }
        if (!typingOff) {
          setTimeout(() => {
            this.$chat_space.find('.chat-profile-status').css('visibility', 'hidden');
            this._restore_chat_subtitle_after_typing();
          }, 3000);
        }
      }
    }
  }

  make_message(content, time, type, name, meta = {}) {
    if (content == null) {
      content = '';
    } else if (typeof content !== 'string') {
      content = String(content);
    }
    const message_class =
      type === 'recipient' ? 'recipient-message' : 'sender-message';
    const $recipient_element = $(document.createElement('div')).addClass(
      message_class
    );
    if (meta.name) {
      $recipient_element.attr('data-message-name', meta.name);
    }
    const $message_element = $(document.createElement('div')).addClass(
      'message-bubble'
    );

    const $name_element = $(document.createElement('div'))
      .addClass('message-name')
      .text(name);

    const n = content.lastIndexOf('/');
    const file_name = content.substring(n + 1) || '';
    let $sanitized_content;

    if (content.startsWith('/files/') && file_name !== '' && file_name !== 'undefined') {
      let $url;
      if (is_image(file_name)) {
        $url = $(document.createElement('img'));
        $url.attr({ src: content }).addClass('img-responsive chat-image');
        $message_element.css({ padding: '0px', background: 'inherit' });
        $name_element.css({
          color: 'var(--text-muted)',
          'padding-bottom': 'var(--padding-xs)',
        });
      } else {
        $url = $(document.createElement('a'));
        $url.attr({ href: content, target: '_blank' }).text(__(file_name));

        if (type === 'sender') {
          $url.css('color', 'var(--cyan-100)');
        }
      }
      $sanitized_content = $url;
    } else {
      $sanitized_content = __($('<div>').text(content).html());
    }

    if (type === 'sender' && this.profile.room_type === 'Group') {
      $message_element.append($name_element);
    }
    $message_element.append($sanitized_content);
    $recipient_element.append($message_element);

    const $meta_row = $(document.createElement('div')).addClass('message-meta-row');
    $meta_row.append(
      $(document.createElement('span')).addClass('message-time').text(__(time))
    );
    if (type === 'recipient') {
      const rr = meta.read_receipts || { delivered: [], read: [] };
      $meta_row.append(this.receipt_status_html(rr));
    }
    $recipient_element.append($meta_row);

    return $recipient_element;
  }

  async handle_send_message(attachment) {
    const $type_message = this.$chat_space.find('.type-message');
    let content = null;

    if (attachment) {
      content = attachment;
    } else {
      content = $type_message.val();
    }

    if (!content || content.length === 0) {
      return;
    }
    this.typing = false;
    if (this.timeout) {
      clearTimeout(this.timeout);
    }

    if (
      this.profile.is_admin === true &&
      frappe.Chat.settings.user.enable_message_tone === 1
    ) {
      play_chat_sound('chat-message-send');
    }

    const meta = {
      name: null,
      read_receipts: { delivered: [], read: [] },
      sender_email: this.profile.user_email,
    };
    const $row = this.make_message(
      content,
      get_time(),
      'recipient',
      this.profile.user,
      meta
    );
    this.$chat_space_container.append($row);
    if (!attachment) {
      $type_message.val('');
    }
    scroll_to_bottom(this.$chat_space_container);
    {
      const pu = chat_image_url_from_content(content);
      if (pu) {
        update_desk_chat_toolbar_preview(pu);
      }
    }

    try {
      const sent = await send_message(
        content,
        this.profile.user,
        this.profile.room,
        this.profile.user_email
      );
      if (sent && sent.name) {
        $row.attr('data-message-name', sent.name);
        this.apply_receipt_ui($row, sent.read_receipts);
      }
      if (sent?.creation && this.profile.room_type === 'Group') {
        this.profile.last_room_activity = sent.creation;
        this._apply_peer_last_seen_label(null);
      }
    } catch (error) {
      frappe.msgprint({
        title: __('Error'),
        message: __('Something went wrong. Please refresh and try again.'),
      });
      $row.remove();
    }
  }

  receive_message(res, time) {
    if (!res) {
      return;
    }
    if (res.sender_email === this.profile.user_email) {
      return;
    }
    if (!this.$chat_space_container?.length || !this._messages_ready) {
      this._pending_room_messages.push({ res, time });
      return;
    }
    if (res.name && this.find_message_row(res.name).length) {
      return;
    }
    this._append_incoming_message(res, time);
  }

  _append_incoming_message(res, time) {
    let chat_type = 'sender';
    if (res.sender_email === this.profile.user_email) {
      return;
    }
    if (res.name && this.find_message_row(res.name).length) {
      return;
    }

    if (
      this.profile.is_admin === true &&
      $('.chat-element').is(':visible') &&
      frappe.Chat.settings.user.enable_message_tone === 1
    ) {
      play_chat_sound('chat-message-receive');
    }

    if (this.profile.room_type === 'Guest') {
      if (this.profile.is_admin === true && res.user !== 'Guest') {
        chat_type = 'recipient';
      }
    }

    const meta = {
      name: res.name,
      read_receipts: res.read_receipts,
      sender_email: res.sender_email,
    };
    this.$chat_space_container.append(
      this.make_message(res.content, time, chat_type, res.user, meta)
    );
    scroll_to_bottom(this.$chat_space_container);

    {
      const pu = chat_image_url_from_content(res.content);
      if (pu) {
        update_desk_chat_toolbar_preview(pu);
      }
    }

    if (res.name) {
      void update_message_receipt(
        res.name,
        this.profile.room,
        this.profile.user_email,
        'delivered'
      );
    }

    if (res.creation && this.profile.room_type === 'Group') {
      this.profile.last_room_activity = res.creation;
      this._apply_peer_last_seen_label(null);
    }
  }

  render() {
    if (
      frappe.Chat &&
      frappe.Chat._active_chat_space &&
      frappe.Chat._active_chat_space !== this
    ) {
      frappe.Chat._active_chat_space.teardown();
    }
    frappe.Chat._active_chat_space = this;

    this.$wrapper.html(this.$chat_space);
    this.setup_events();

    if (this.$chat_space_container?.length && this.$chat_space_container[0]) {
      scroll_to_bottom(this.$chat_space_container);
    }
    this.start_message_poll();
    void touch_last_seen(this.profile.room, this.profile.user_email);
    void this.refresh_peer_last_seen_ui();
    void mark_message_read(this.profile.room, this.profile.user_email);
    void sync_message_read_state(this.profile.room, this.profile.user_email);
  }
}
