# Copyright (c) 2026, martinawatsica10
# For license information, please see license.txt

import frappe
from frappe.model.document import Document


class ChatRoom(Document):
	def get_members(self):
		if self.type == "Guest":
			return self._guest_member_emails()
		if self.members:
			return [x.strip() for x in self.members.split(",") if x.strip()]
		return []

	def _guest_member_emails(self):
		from chat.utils import get_chat_settings_doc

		emails = set()
		if self.guest:
			ge = frappe.db.get_value("Chat Profile", self.guest, "email")
			if ge:
				emails.add(ge)
		for row in self.users or []:
			if getattr(row, "user", None):
				emails.add(row.user)
		if not self.users:
			for op in get_chat_settings_doc().chat_operators or []:
				if getattr(op, "user", None):
					emails.add(op.user)
		return list(emails)
