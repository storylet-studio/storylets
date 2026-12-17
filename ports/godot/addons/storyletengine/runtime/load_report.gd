@tool   # editor-reachable alongside the engine
# The load report: what a load, a restore or a durable half had to change to fit this build. One walk serves
# both entry points. preview_load runs it and returns the report; load_game runs it, returns the same report,
# and applies the CLEANED state the walk produced, so the two can never disagree about what a save costs.
#
# A reported property's "path" is the engine's property address, spelled exactly as list_properties() prints
# it and as get_property and set_property take it: "story.name", or "scope.owner.name" with the owner's gameId,
# so someone reading a report can paste it straight back in. No "@", which belongs to the expression language.
# An owner the build no longer has keeps the id the save arrived with, since it has no gameId left. No
# class_name: the engine preloads it.
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")

## The sort key separator, a UNIT SEPARATOR, which can't occur in an id, a gameId or a property name.
const SORT_SEP := "\u001f"


## The report under construction, unsorted until finish_report orders it.
static func empty_draft() -> Dictionary:
	return {
		"evicted": [], "droppedCooldowns": [], "droppedSpent": [],
		"droppedProperties": [], "defaultedProperties": [], "retypedProperties": [],
	}


## Walk one bag's saved values against one bag's declarations: report the values with no declaration, the
## declarations with no value and the values that no longer fit, and return the values that survive. Whether
## a value fits is the kernel's value_fits, which Patterplay's loads use too.
static func _walk_scope(decls: Array, saved: Dictionary, prefix: String, flow, draft: Dictionary) -> Dictionary:
	var by_name := {}
	for d in decls:
		by_name[str(d["name"])] = d
	var clean := {}
	for name in saved:
		var entry := {"path": prefix + str(name)}
		if flow != null:
			entry["flow"] = flow
		if not by_name.has(name):
			(draft["droppedProperties"] as Array).append(entry)
			continue
		if not StoryletPropertyBag.value_fits(by_name[name], saved[name]):
			(draft["retypedProperties"] as Array).append(entry)
			continue
		clean[name] = saved[name]
	for d in decls:
		var dname := str(d["name"])
		if not saved.has(dname):
			var missing := {"path": prefix + dname}
			if flow != null:
				missing["flow"] = flow
			(draft["defaultedProperties"] as Array).append(missing)
	return clean


## The same walk over all five scopes of one side. An owner the save carries and the build no longer has drops
## whole, since its bag is gone; an owner the build has and the save lacks keeps every default.
static func walk_partition(engine, decls: Dictionary, values: Dictionary, flow, draft: Dictionary) -> Dictionary:
	var out := {"story": _walk_scope(decls["story"], values.get("story", {}), "story.", flow, draft),
		"box": {}, "deck": {}, "hand": {}, "value": {}}
	for kind in Properties.OWNED_KINDS:
		var decl_kind: Dictionary = decls[kind]
		var saved_kind: Dictionary = values.get(kind, {})
		var ids := {}
		for id in decl_kind:
			ids[id] = true
		for id in saved_kind:
			ids[id] = true
		var ordered: Array = ids.keys()
		ordered.sort()
		for id in ordered:
			out[kind][id] = _walk_scope(decl_kind.get(id, []), saved_kind.get(id, {}),
				Addresses.address_of(engine, kind, id) + ".", flow, draft)
	return out


## Sort by a string key made of `fields` joined, by code unit, the same on every runtime.
static func sort_by_key(list: Array, fields: Array) -> Array:
	var keyed: Array = []
	for entry in list:
		var parts: Array = []
		for f in fields:
			parts.append(str((entry as Dictionary).get(f, "")))
		keyed.append({"k": SORT_SEP.join(parts), "v": entry})
	keyed.sort_custom(func(a, b): return str(a["k"]) < str(b["k"]))
	var out: Array = []
	for e in keyed:
		out.append(e["v"])
	return out


## Evictions in report order: by flow, hand, card, then reason.
static func sort_evictions(evicted: Array) -> Array:
	return sort_by_key(evicted, ["flow", "hand", "card", "reason"])


## Order the draft and answer the identity questions. `saved_content` is the content block the save carries;
## a single-flow restore has none, so its caller passes the bundle's own and no drift is reported.
static func finish_report(bundle_content: Dictionary, saved_content: Dictionary, flows_in_order: Array, draft: Dictionary) -> Dictionary:
	var evicted := sort_evictions(draft["evicted"])
	var dropped_cooldowns := sort_by_key(draft["droppedCooldowns"], ["flow", "card"])
	var dropped_spent: Array = (draft["droppedSpent"] as Array).duplicate()
	dropped_spent.sort()
	var dropped_props := sort_by_key(draft["droppedProperties"], ["flow", "path"])
	var defaulted_props := sort_by_key(draft["defaultedProperties"], ["flow", "path"])
	var retyped_props := sort_by_key(draft["retypedProperties"], ["flow", "path"])
	var saved_version := str(saved_content.get("version", ""))
	var saved_hash := str(saved_content.get("hash", ""))
	var bundle_version := str(bundle_content.get("version", ""))
	var bundle_hash := str(bundle_content.get("hash", ""))
	var drift := saved_version != bundle_version or saved_hash != bundle_hash
	return {
		# "flows" is what the load restores, not something it had to change, so it never makes a report
		# inexact.
		"exact": not drift and evicted.is_empty() and dropped_cooldowns.is_empty()
			and dropped_spent.is_empty() and dropped_props.is_empty()
			and defaulted_props.is_empty() and retyped_props.is_empty(),
		"project": str(bundle_content.get("project", "")),
		"version": {"saved": saved_version, "bundle": bundle_version},
		"hash": {"saved": saved_hash, "bundle": bundle_hash},
		"flows": flows_in_order,
		"evicted": evicted,
		"droppedCooldowns": dropped_cooldowns,
		"droppedSpent": dropped_spent,
		"droppedProperties": dropped_props,
		"defaultedProperties": defaulted_props,
		"retypedProperties": retyped_props,
	}
