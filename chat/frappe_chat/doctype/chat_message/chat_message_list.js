// Copyright (c) 2026, martinawatsica10
// For license information, please see license.txt

frappe.listview_settings['Chat Message'] = {
  filters: [['sender_email', '=', frappe.session.user]],
};
