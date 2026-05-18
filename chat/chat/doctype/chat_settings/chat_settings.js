// Copyright (c) 2026, martinawatsica10
// For license information, please see license.txt

frappe.ui.form.on('Chat Settings', {
  after_save: function (frm) {
    $('.chat-app').remove();
    $('.chat-navbar-icon').remove();
    $('.chat-toolbar-chat').remove();
    if (frm.doc.enable_chat) {
      new frappe.Chat();
    }
  },
});
