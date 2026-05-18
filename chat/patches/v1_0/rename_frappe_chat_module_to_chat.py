# Copyright (c) 2026, martinawatsica10
"""Align DB module name Frappe Chat -> Chat (matches app). Standard Module Def cannot use rename_doc."""

import frappe

OLD_MODULE = "Frappe Chat"
NEW_MODULE = "Chat"


def execute():
	# DocTypes: must use the app module name so controllers resolve during migrate/uninstall.
	frappe.db.sql(
		"UPDATE `tabDocType` SET `module`=%s WHERE `module`=%s",
		(NEW_MODULE, OLD_MODULE),
	)

	# Other Desk metadata that stores module as plain text (best-effort).
	for doctype in ("Workspace", "Report", "Dashboard", "Page", "Number Card"):
		if not frappe.db.has_table(doctype):
			continue
		if not frappe.db.has_column(doctype, "module"):
			continue
		frappe.db.sql(
			f"UPDATE `tab{doctype}` SET `module`=%s WHERE `module`=%s",
			(NEW_MODULE, OLD_MODULE),
		)

	# Module Def: standard modules are not renameable via rename_doc; use SQL.
	if not frappe.db.exists("Module Def", OLD_MODULE):
		frappe.db.commit()
		frappe.clear_cache()
		return

	if frappe.db.exists("Module Def", NEW_MODULE):
		frappe.db.sql('DELETE FROM `tabModule Def` WHERE `name`=%s', (OLD_MODULE,))
	else:
		frappe.db.sql(
			'UPDATE `tabModule Def` SET `name`=%s, `module_name`=%s WHERE `name`=%s',
			(NEW_MODULE, NEW_MODULE, OLD_MODULE),
		)

	frappe.db.commit()
	frappe.clear_cache()
