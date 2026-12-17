@tool   # editor-reachable alongside the engine
# The registry keys the engine keeps its bags under, a save's registry sections sorted back into sides, and the
# order a JavaScript object gives its keys. The keys are in every save, so every runtime writes the same ones.
# Owners are keyed by INTERNAL id, so a save survives a rename, and an id is escaped (`%` and `/`) so no two
# keys can meet. No class_name: the engine and its flows preload it.
extends RefCounted

const Properties := preload("res://addons/storyletengine/runtime/properties.gd")

## The owner label on everything the engine registers: named in a clash error, and carried on the registry's
## examiner rows, so one inspector can group a combined game by engine.
const OWNER := "Storylet Engine"


static func esc(id: String) -> String:
	return id.replace("%", "%25").replace("/", "%2F")


static func unesc(id: String) -> String:
	return id.replace("%2F", "/").replace("%25", "%")


## A shared owned bag's key. The shared `@story` is registered as `story`.
static func shared_key(kind: String, id: String) -> String:
	return "storylets/%s/%s" % [kind, esc(id)]


## The start of every key a flow's bags use.
static func flow_prefix(flow_id: String) -> String:
	return "storylets/flow/%s/" % esc(flow_id)


## A flow's key: kind "story" takes no id.
static func flow_key(flow_id: String, kind: String, id: String = "") -> String:
	if kind == "story":
		return flow_prefix(flow_id) + "story"
	return "%s%s/%s" % [flow_prefix(flow_id), kind, esc(id)]


## One side's values, empty: {"story": {}, "box": {}, "deck": {}, "hand": {}, "value": {}}.
static func empty_partition() -> Dictionary:
	return {"story": {}, "box": {}, "deck": {}, "hand": {}, "value": {}}


static var _shared_key_re := RegEx.create_from_string("^storylets/(box|deck|hand|value)/([^/]+)$")
static var _flow_story_re := RegEx.create_from_string("^storylets/flow/([^/]+)/story$")
static var _flow_key_re := RegEx.create_from_string("^storylets/flow/([^/]+)/(box|deck|hand|value)/([^/]+)$")


## Sort a registry save's sections back into sides, for the load's walk: the shared side, each flow's (only
## the flows the save restores; the rest are dropped), and everything that isn't this engine's, passed
## through. {"shared": side, "flows": {flow id: side}, "rest": sections}.
static func partitions_from_sections(sections: Dictionary, flow_ids: Dictionary) -> Dictionary:
	var shared := empty_partition()
	var flows := {}
	var rest := {}
	var flow_of := func(escaped: String) -> Variant:
		var id := unesc(escaped)
		if not flow_ids.has(id):
			return null
		if not flows.has(id):
			flows[id] = empty_partition()
		return flows[id]
	for key in sections:
		var k := str(key)
		var values: Dictionary = sections[key]
		var m: RegExMatch
		if k == "story":
			shared["story"] = values
			continue
		m = _shared_key_re.search(k)
		if m != null:
			shared[m.get_string(1)][unesc(m.get_string(2))] = values
			continue
		m = _flow_story_re.search(k)
		if m != null:
			var p = flow_of.call(m.get_string(1))
			if p != null:
				p["story"] = values
			continue
		m = _flow_key_re.search(k)
		if m != null:
			var p = flow_of.call(m.get_string(1))
			if p != null:
				p[m.get_string(2)][unesc(m.get_string(3))] = values
			continue
		if not k.begins_with("storylets/"):
			rest[k] = values
	return {"shared": shared, "flows": flows, "rest": rest}


## A cleaned side as registry sections, keyed the way its bags register: `flow_id` null for the shared side.
## Empty sections are left out: they'd load nothing, and a section for a bag that never registers would wait
## in the registry for ever.
static func sections_of(p: Dictionary, flow_id, out: Dictionary) -> void:
	if not (p["story"] as Dictionary).is_empty():
		out["story" if flow_id == null else flow_key(flow_id, "story")] = p["story"]
	for kind in Properties.OWNED_KINDS:
		for id in p[kind]:
			if not (p[kind][id] as Dictionary).is_empty():
				out[shared_key(kind, id) if flow_id == null else flow_key(flow_id, kind, id)] = p[kind][id]


# --- JavaScript object key order ------------------------------------------------
#
# JS is the contract for every keyed result, and any JS that reads a save sees its keys in JS object order
# whatever wrote it (JSON.parse applies it): the integer-like keys first, ascending, then the rest in the
# order given. So the save's flows, the order a load reopens them, and a deal's or a board's hands all follow
# it here too.

## Keys in the order a JS object holds them.
static func js_key_order(keys: Array) -> Array:
	var ints: Array = []
	var rest: Array = []
	for k in keys:
		if _is_array_index(str(k)):
			ints.append(k)
		else:
			rest.append(k)
	if ints.is_empty():
		return keys
	ints.sort_custom(func(a, b) -> bool: return str(a).to_int() < str(b).to_int())
	return ints + rest


## The same Dictionary in JS object order: itself when no key is integer-like, which is nearly always.
static func js_ordered(d: Dictionary) -> Dictionary:
	var keys := js_key_order(d.keys())
	if keys == d.keys():
		return d
	var out := {}
	for k in keys:
		out[k] = d[k]
	return out


## A JS array index: "0", or digits with no leading zero, below 2^32 - 1. Only those are ordered first;
## "007" and "4294967295" are ordinary keys.
static func _is_array_index(k: String) -> bool:
	if k == "0":
		return true
	if k.is_empty() or k.length() > 10 or k.begins_with("0"):
		return false
	for i in k.length():
		var c := k.unicode_at(i)
		if c < 48 or c > 57:
			return false
	return k.to_int() < 4294967295
