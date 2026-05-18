# Copyright (c) 2026, martinawatsica10
# For license information, please see license.txt

import frappe
from frappe.model.document import Document


class ChatMessage(Document):
	def before_insert(self):
		if self.read_receipts in (None, "", "{}"):
			self.read_receipts = {"delivered": [], "read": []}
