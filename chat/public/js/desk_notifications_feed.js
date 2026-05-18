/**
 * Show Frappe Notification Log entries at the top of workspace (home) pages.
 * The bell dropdown still works; this makes the same items visible on the main canvas.
 */

function notification_feed_day_key(creation) {
  if (!creation) return '';
  return String(creation).substring(0, 10);
}

function get_notification_item_href(doc) {
  if (doc.link) return doc.link;
  const link_doctype = doc.document_type || 'Notification Log';
  const link_docname = doc.document_name || doc.name;
  if (!link_docname) {
    return '#';
  }
  return frappe.utils.get_form_link(link_doctype, link_docname);
}

function render_notification_feed_rows($list, logs) {
  let prev_day = null;
  logs.forEach((log) => {
    const day_key = notification_feed_day_key(log.creation);
    if (day_key && day_key !== prev_day) {
      prev_day = day_key;
      const label = frappe.datetime.global_date_format(day_key);
      $list.append(
        `<li class="desk-notifications-feed__day" role="presentation">${frappe.utils.escape_html(label)}</li>`
      );
    }

    const href = get_notification_item_href(log);
    const unread = !cint(log.read);
    const time = frappe.datetime.comment_when(log.creation);
    const avatar_html = frappe.avatar(log.from_user, 'avatar-medium user-avatar');

    const $row = $(`<li class="desk-notifications-feed__item ${unread ? 'desk-notifications-feed__item--unread' : ''}">
			<a class="desk-notifications-feed__link"></a>
		</li>`);
    const $a = $row.find('a');
    $a.attr('href', href);
    $a.append(
      `<span class="desk-notifications-feed__avatar">${avatar_html}</span>
			<span class="desk-notifications-feed__text">
				<span class="desk-notifications-feed__subject"></span>
				<span class="desk-notifications-feed__meta text-muted">${frappe.utils.escape_html(time)}</span>
			</span>`
    );
    $a.find('.desk-notifications-feed__subject').html(log.subject || '');

    $a.on('click', () => {
      if (unread) {
        frappe.call({
          method: 'frappe.desk.doctype.notification_log.notification_log.mark_as_read',
          args: { docname: log.name },
          btn: $a,
        });
      }
    });

    $list.append($row);
  });
}

function refreshDeskNotificationsPanel() {
  $('.desk-notifications-feed').remove();

  if (typeof frappe === 'undefined' || !('desk' in frappe)) return;
  if (!frappe.session || frappe.session.user === 'Guest') return;
  if (frappe.boot?.desk_settings?.notifications === false) return;

  const ns = frappe.boot.notification_settings;
  if (ns && !cint(ns.enabled)) return;

  const route = frappe.get_route();
  if (!route || route[0] !== 'Workspaces') return;

  const $main = $('.layout-main-section');
  if (!$main.length) return;

  const $panel = $(`<div class="desk-notifications-feed">
		<div class="desk-notifications-feed__header">
			<h5 class="desk-notifications-feed__title">${__('Notifications')}</h5>
			<div class="desk-notifications-feed__actions">
				<button type="button" class="btn btn-xs btn-default desk-notifications-feed__mark-all">${__('Mark all read')}</button>
				<button type="button" class="btn btn-xs btn-primary desk-notifications-feed__view-all">${__('View all')}</button>
			</div>
		</div>
		<div class="desk-notifications-feed__body">
			<div class="desk-notifications-feed__loading text-muted">${__('Loading…')}</div>
		</div>
	</div>`);

  $main.prepend($panel);

  $panel.find('.desk-notifications-feed__view-all').on('click', () => {
    frappe.set_route('List', 'Notification Log');
  });

  $panel.find('.desk-notifications-feed__mark-all').on('click', () => {
    frappe.call({
      method: 'frappe.desk.doctype.notification_log.notification_log.mark_all_as_read',
      callback: () => refreshDeskNotificationsPanel(),
    });
  });

  frappe.call({
    method: 'frappe.desk.doctype.notification_log.notification_log.get_notification_logs',
    args: { limit: 15 },
    type: 'GET',
    callback: (r) => {
      const $body = $panel.find('.desk-notifications-feed__body');
      $body.empty();
      if (!r.message?.notification_logs?.length) {
        $body.append(
          `<div class="desk-notifications-feed__empty text-muted">${__('No notifications yet. They will appear here and in the bell menu.')}</div>`
        );
        return;
      }
      frappe.update_user_info(r.message.user_info);
      const $list = $('<ul class="desk-notifications-feed__list list-unstyled"></ul>');
      render_notification_feed_rows($list, r.message.notification_logs);
      $body.append($list);
    },
    error: () => $panel.remove(),
  });
}

let _feed_bootstrapped = false;

export function setupDeskNotificationsFeed() {
  if (_feed_bootstrapped) return;
  _feed_bootstrapped = true;

  const debounced = frappe.utils.debounce(refreshDeskNotificationsPanel, 400);

  let armed = false;
  function arm_router() {
    if (armed) return;
    armed = true;
    frappe.router.on('change', debounced);
    debounced();
  }

  $(document).on('app_ready', arm_router);
  if (frappe.app?.sidebar) {
    setTimeout(arm_router, 0);
  }

  frappe.realtime.on('notification', () => {
    if (frappe.get_route()?.[0] === 'Workspaces') debounced();
  });
}
