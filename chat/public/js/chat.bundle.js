// Desk and portal chat widget (ES module bundle for Frappe)
//
// Desk toolbar: `mount_desk_navbar_icon()` prefers the main UI chrome:
// 1) Classic Desktop page — before `.desktop-notifications` (beside bell + avatar).
// 2) Workspace `/desk` — sticky strip in `.main-section > header` (main panel top-right).
// 3) Fallback — sidebar before `.sidebar-notification` (+ `.desk-chat-notify-cluster`).
// Update `resolveDeskChatMount()` after Frappe desk DOM changes; then `bench build --app chat`.

import {
  ChatBubble,
  ChatList,
  ChatSpace,
  ChatWelcome,
  get_settings,
  scroll_to_bottom,
  touch_last_seen,
} from './components';
import { setupDeskNotificationsFeed } from './desk_notifications_feed';
frappe.provide('frappe.Chat');
frappe.provide('frappe.Chat.settings');

/** Spawns a chat widget on any web page */
frappe.Chat = class {
  constructor() {
    this.setup_app();
  }

  /** Same DOM pattern as Frappe sidebar buttons (see sidebar_item.html). */
  getDeskChatToolbarHtml() {
    const icon = frappe.utils.icon(
      'small-message',
      'sm',
      '',
      '',
      'text-ink-gray-7 current-color',
      true
    );
    const title = __('Show Chats');
    const label = __('Chat');
    return `
<div class="sidebar-item-container chat-navbar-icon chat-toolbar-chat" title="${frappe.utils.escape_html(title)}">
  <div class="standard-sidebar-item">
    <a class="item-anchor chat-toolbar-chat-anchor" href="#" role="button" aria-label="${frappe.utils.escape_html(label)}">
      <span class="sidebar-item-icon text-ink-gray-7 chat-toolbar-icon-slot">
        <img class="chat-toolbar-preview-img" alt="" width="28" height="28" decoding="async" hidden="" />
        <span class="chat-toolbar-icon-fallback">${icon}</span>
      </span>
      <span class="sidebar-item-label">${frappe.utils.escape_html(label)}</span>
      <span class="sidebar-item-suffix"><span class="badge" id="chat-notification-count"></span></span>
    </a>
  </div>
</div>`;
  }

  /** Legacy Bootstrap desk navbar (older Frappe). */
  getLegacyNavbarLiHtml() {
    return `
        <li class='nav-item dropdown dropdown-notifications dropdown-mobile chat-navbar-icon' title="${__('Show Chats')}" >
          ${frappe.utils.icon('small-message', 'md')}
          <span class="badge" id="chat-notification-count"></span>
        </li>
    `;
  }

  /** Create all the required elements for chat widget */
  create_app() {
    this.$app_element = $(document.createElement('div'));
    this.$app_element.addClass('chat-app');
    this.$chat_container = $(document.createElement('div'));
    this.$chat_container.addClass('chat-container');
    $('body').append(this.$app_element);
    this.is_open = false;
    this.user_email = '';
    this._last_seen_timer = null;

    this.$chat_element = $(document.createElement('div'))
      .addClass('chat-element')
      .hide();

    this.$chat_element.append(`
			<span class="chat-cross-button">
				${frappe.utils.icon('close', 'lg')}
			</span>
		`);
    this.$chat_element.append(this.$chat_container);
    this.$chat_element.appendTo(this.$app_element);

    this.chat_bubble = new ChatBubble(this);
    this.chat_bubble.render();

    if (this.is_desk === true) {
      frappe.Chat._instance_for_nav = this;
      this._desk_toolbar_html = this.getDeskChatToolbarHtml();
      this._legacy_navbar_html = this.getLegacyNavbarLiHtml();
      this.wireDeskChatToolbar();
    }
    this.setup_events();
  }

  /** Sticky strip above `#body` — workspace `/desk` main panel (see `desk.html`). */
  ensureMainDeskHeaderSlot() {
    const $header = $('.main-section > header').first();
    if (!$header.length) {
      return $();
    }
    let $bar = $header.find('.desk-main-top-bar');
    if (!$bar.length) {
      $header.append(`
<div class="desk-main-top-bar">
  <div class="desk-main-top-bar__leading"></div>
  <div class="desk-main-top-bar__actions"></div>
</div>`);
      $bar = $header.find('.desk-main-top-bar');
    }
    return $bar.find('.desk-main-top-bar__actions').first();
  }

  /**
   * Where to place the desk chat control (main UI first, sidebar last).
   * @returns {{ kind: 'before', $el: JQuery } | { kind: 'append', $parent: JQuery } | null}
   */
  resolveDeskChatMount() {
    const $desktopBell = $('.desktop-notifications').first();
    if ($desktopBell.length) {
      return { kind: 'before', $el: $desktopBell };
    }

    const $slot = this.ensureMainDeskHeaderSlot();
    if ($slot.length) {
      return { kind: 'append', $parent: $slot };
    }

    const $beforeBell = $('.standard-items-sections .sidebar-notification');
    if ($beforeBell.length) {
      return { kind: 'before', $el: $beforeBell.first() };
    }
    const $bodyBell = $('.body-sidebar .sidebar-notification');
    if ($bodyBell.length) {
      return { kind: 'before', $el: $bodyBell.first() };
    }
    const $anyBell = $('.sidebar-notification');
    if ($anyBell.length) {
      return { kind: 'before', $el: $anyBell.first() };
    }

    const $search = $('.standard-items-sections .navbar-search-bar').first();
    if ($search.length) {
      return { kind: 'after', $el: $search };
    }
    const $searchLoose = $('.body-sidebar .navbar-search-bar, .navbar-search-bar').first();
    if ($searchLoose.length) {
      return { kind: 'after', $el: $searchLoose };
    }

    const $section = $('.standard-items-sections').first();
    if ($section.length) {
      const $kids = $section.children();
      if ($kids.length >= 2) {
        return { kind: 'before', $el: $kids.eq($kids.length - 1) };
      }
      if ($kids.length === 1) {
        return { kind: 'before', $el: $kids.first() };
      }
    }

    return null;
  }

  /** If chat left the sidebar cluster, leave the notification row intact. */
  cleanupDeskChatNotifyCluster() {
    $('.desk-chat-notify-cluster').each(function () {
      const $cluster = $(this);
      if ($cluster.find('.chat-toolbar-chat').length) {
        return;
      }
      const $bell = $cluster.find('.sidebar-notification').first();
      if ($bell.length) {
        $bell.insertBefore($cluster);
      }
      $cluster.remove();
    });
  }

  /** Keep chat and the system notification bell side‑by‑side in the sidebar (not separated by Search). */
  clusterDeskChatWithNotifications() {
    const $chat = $('.standard-items-sections .chat-toolbar-chat').first();
    const $bell = $('.standard-items-sections .sidebar-notification').first();
    if (!$chat.length || !$bell.length) {
      return;
    }
    if ($chat.parent().hasClass('desk-chat-notify-cluster')) {
      return;
    }
    const $cluster = $('<div class="desk-chat-notify-cluster"></div>');
    $chat.before($cluster);
    $cluster.append($chat);
    $cluster.append($bell);
  }

  pruneEmptyMainDeskHeaderStrip() {
    $('.desk-main-top-bar').each(function () {
      const $bar = $(this);
      if (!$bar.find('.desk-main-top-bar__actions').children().length) {
        $bar.remove();
      }
    });
  }

  finalizeDeskChatToolbarPlacement($chat) {
    if (!$chat || !$chat.length) {
      return;
    }
    const inSidebar = $chat.closest('.standard-items-sections').length > 0;
    $chat.toggleClass('chat-toolbar-chat--desk-main', !inSidebar);
    this.cleanupDeskChatNotifyCluster();
    if (inSidebar) {
      this.clusterDeskChatWithNotifications();
    }
  }

  /**
   * Insert into main desk chrome (desktop navbar, main header strip, or sidebar).
   * Relocates the existing node when the preferred mount changes (route / layout).
   */
  mount_desk_navbar_icon() {
    if (!this._desk_toolbar_html) {
      this.syncDeskBubbleVisibility();
      return false;
    }

    this.pruneEmptyMainDeskHeaderStrip();

    const mount = this.resolveDeskChatMount();
    let $chat = $('.chat-toolbar-chat').first();

    if (!mount) {
      const $legacy = $('header.navbar > .container > .navbar-collapse > ul');
      if (!$chat.length && $legacy.length && this._legacy_navbar_html) {
        $legacy.prepend(this._legacy_navbar_html);
      }
      $chat = $('.chat-toolbar-chat').first();
      if ($chat.length) {
        this.finalizeDeskChatToolbarPlacement($chat);
      }
      this.pruneEmptyMainDeskHeaderStrip();
      this.syncDeskBubbleVisibility();
      return $('.chat-toolbar-chat').length > 0 || $('li.chat-navbar-icon').length > 0;
    }

    let misplaced = true;
    if ($chat.length) {
      if (mount.kind === 'append') {
        misplaced = $chat.parent()[0] !== mount.$parent[0];
      } else if (mount.kind === 'before') {
        misplaced = $chat.next()[0] !== mount.$el[0];
      } else if (mount.kind === 'after') {
        misplaced = $chat.prev()[0] !== mount.$el[0];
      }
    }

    if (!$chat.length || misplaced) {
      if ($chat.length) {
        $chat.detach();
      } else {
        $chat = $(this._desk_toolbar_html);
      }

      if (mount.kind === 'before') {
        mount.$el.before($chat);
      } else if (mount.kind === 'after') {
        mount.$el.after($chat);
      } else {
        mount.$parent.append($chat);
      }
    }

    $chat = $('.chat-toolbar-chat').first();
    this.finalizeDeskChatToolbarPlacement($chat);
    this.pruneEmptyMainDeskHeaderStrip();
    this.syncDeskBubbleVisibility();
    return true;
  }

  /** On desk, hide floating bubble when toolbar shortcut exists; otherwise show it (“anywhere”). */
  syncDeskBubbleVisibility() {
    if (!this.is_desk || !this.chat_bubble?.$chat_bubble) return;
    const hasToolbar =
      $('.chat-toolbar-chat').length > 0 ||
      $('header.navbar .chat-navbar-icon').length > 0 ||
      $('.desk-main-top-bar .chat-navbar-icon').length > 0;
    this.chat_bubble.$chat_bubble
      .find('.chat-bubble')
      .toggleClass('d-none', hasToolbar);
  }

  wireDeskChatToolbar() {
    const tryMount = () => {
      if (!frappe.Chat._instance_for_nav) return;
      frappe.Chat._instance_for_nav.mount_desk_navbar_icon();
    };

    tryMount();
    [30, 120, 400, 1200, 2800].forEach((ms) => setTimeout(tryMount, ms));

    if (!frappe.Chat._desk_wired) {
      frappe.Chat._desk_wired = true;
      $(document).on('app_ready', () => setTimeout(tryMount, 0));
      $(document).on('sidebar_setup', () => setTimeout(tryMount, 0));
      $(document).on('page-change', () => setTimeout(tryMount, 0));
      frappe.router.on(
        'change',
        frappe.utils.debounce(() => setTimeout(tryMount, 0), 120)
      );
    }
  }

  /** Load dependencies and fetch the settings */
  async setup_app() {
    try {
      const token = localStorage.getItem('guest_token') || '';
      const res = await get_settings(token);
      this.is_admin = res.is_admin;
      this.is_desk = 'desk' in frappe;

      if (res.enable_chat === false || (!this.is_desk && this.is_admin)) {
        return;
      }

      this.create_app();
      await frappe.socketio.init(res.socketio_port);

      frappe.Chat.settings = {};
      frappe.Chat.settings.user = res.user_settings;
      frappe.Chat.settings.unread_count = 0;

      this.user_email = res.user_email || '';

      if (res.is_admin) {
        this.chat_list = new ChatList({
          $wrapper: this.$chat_container,
          user: res.user,
          user_email: res.user_email,
          is_admin: res.is_admin,
        });
        this.chat_list.render();
      } else if (res.is_verified) {
        this.chat_space = new ChatSpace({
          $wrapper: this.$chat_container,
          profile: {
            room_name: res.guest_title,
            room: res.room,
            is_admin: res.is_admin,
            user: res.user,
            user_email: res.user_email,
            room_type: res.room_type || 'Guest',
            members: res.room_members || '',
            guest_email: res.guest_email || res.user_email,
            caller_id: res.caller_id || '',
            peer_last_seen: res.peer_last_seen || null,
            opposite_person_email: res.opposite_person_email || null,
          },
        });
      } else {
        this.chat_welcome = new ChatWelcome({
          $wrapper: this.$chat_container,
          profile: {
            name: res.guest_title,
            is_admin: res.is_admin,
            chat_status: res.chat_status,
          },
        });
        this.chat_welcome.render();
      }
      this._start_last_seen_heartbeat();
      frappe.Chat._instance = this;
    } catch (error) {
      console.error(error);
      if ('desk' in frappe && frappe.session && frappe.session.user !== 'Guest') {
        frappe.show_alert(
          {
            message: __('Chat could not load. Try refreshing the page.'),
            indicator: 'red',
          },
          7
        );
      }
    }
  }

  _start_last_seen_heartbeat() {
    if (this._last_seen_timer) {
      clearInterval(this._last_seen_timer);
    }
    this._last_seen_timer = setInterval(() => {
      if (!this.is_open || !this.user_email) {
        return;
      }
      if (this.chat_list) {
        void touch_last_seen('', this.user_email);
      } else if (this.chat_space?.profile?.room) {
        void touch_last_seen(this.chat_space.profile.room, this.user_email);
      }
    }, 120000);
  }

  show_chat_widget() {
    this.is_open = true;
    this.$chat_element.fadeIn(250);
    if (typeof this.chat_space !== 'undefined') {
      scroll_to_bottom(this.chat_space.$chat_space_container);
    }
    if (this.user_email) {
      if (this.chat_space?.profile?.room) {
        void touch_last_seen(this.chat_space.profile.room, this.user_email);
      } else {
        void touch_last_seen('', this.user_email);
      }
    }
  }

  hide_chat_widget() {
    this.is_open = false;
    this.$chat_element.fadeOut(300);
  }

  should_close(e) {
    const chat_app = $('.chat-app');
    const navbar = $('.navbar');
    const sidebar = $(
      '.body-sidebar-container, .body-sidebar, .chat-toolbar-chat, .desk-main-top-bar, .desktop-navbar'
    );
    const modal = $('.modal');
    return (
      !chat_app.is(e.target) &&
      chat_app.has(e.target).length === 0 &&
      !navbar.is(e.target) &&
      navbar.has(e.target).length === 0 &&
      !sidebar.is(e.target) &&
      sidebar.has(e.target).length === 0 &&
      !modal.is(e.target) &&
      modal.has(e.target).length === 0
    );
  }

  setup_events() {
    const me = this;
    $(document).off('click.chat-navbar');
    $(document).on('click.chat-navbar', '.chat-toolbar-chat-anchor', function (e) {
      e.preventDefault();
      me.chat_bubble.change_bubble();
    });
    $(document).on('click.chat-navbar', '.chat-navbar-icon:not(.chat-toolbar-chat) a', function (e) {
      e.preventDefault();
      me.chat_bubble.change_bubble();
    });
    $(document).on('click.chat-navbar', 'li.chat-navbar-icon', function (e) {
      e.preventDefault();
      me.chat_bubble.change_bubble();
    });

    $(document).mouseup(function (e) {
      if (me.should_close(e) && me.is_open === true) {
        me.chat_bubble.change_bubble();
      }
    });
  }
};

/**
 * Open the chat widget and navigate to a room (desk list) or refresh the guest thread.
 * Used by desktop notification click handlers.
 *
 * @param {string} roomId — Chat Room name (e.g. CR.00001)
 */
frappe.Chat.open_room = function (roomId) {
  if (!roomId) {
    return;
  }
  const w = frappe.Chat._instance;
  if (!w) {
    return;
  }
  if (!w.is_open) {
    w.chat_bubble?.change_bubble();
  }
  if (w.chat_list) {
    const found = w.chat_list.chat_rooms.find((entry) => entry[0] === roomId);
    if (found) {
      void found[1].open_chat_space();
      return;
    }
    void w.chat_list.fetch_and_setup_rooms().then(() => {
      const again = w.chat_list.chat_rooms.find((entry) => entry[0] === roomId);
      if (again) {
        void again[1].open_chat_space();
      }
    });
    return;
  }
  if (w.chat_space?.profile?.room === roomId) {
    void w.chat_space.refresh_from_server();
  }
};

$(function () {
  new frappe.Chat();
  setupDeskNotificationsFeed();
});
