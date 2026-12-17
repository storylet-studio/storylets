@tool   # editor-reachable alongside the engine
# An outcome's writes. A play is all or nothing, so each change target is resolved and checked first
# (plan_write), writing nothing; then every value is worked out against the state before the play; then the
# writes land (land_write). A refusal only the landing can meet puts back what the earlier writes replaced
# (undo_write). No class_name: each flow preloads it.
#
# A plan is {"kind": "host" | "bag" | "scope", "target", "name", "path", ...}: "scope" for a host scope
# ("host") or another engine's scope ("scope"), "bag" for the bag that declares the name. "path" is where it
# will land, in the address grammar, for the trace.
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")

## A change target. \z, not $: PCRE's $ also matches before a trailing newline, so "@story.gold\n" would be a
## target here and is refused in JS.
static var _change_target_re := RegEx.create_from_string("^@([a-z][a-z0-9_]*)\\.([A-Za-z_][A-Za-z0-9_-]*)\\z")


## Resolve and check one change target, writing nothing: the plan, or {"error": message}. Every refusal the
## engine can know in advance is met here, so a play checks all its targets before any write lands. `stores`
## is the playing flow's own side; `entry` the played card's {"card", "deck", "box"}.
static func plan_write(engine, stores: Dictionary, target: String, entry: Dictionary, hand_env: Dictionary) -> Dictionary:
	var m := _change_target_re.search(target)
	if m == null:
		return {"error": 'bad change target "%s"' % target}
	var scope := m.get_string(1)
	var name := m.get_string(2)
	if engine.is_host_scope(scope):
		if not engine.host_can_set(scope):
			return {"error": "@%s.%s cannot be written: the host bound @%s read-only" % [scope, name, scope]}
		# The story's own promise (writable: false on the declaration, or on its scope), kept here because here
		# is where the story writes. It's asked before the write seam, so an outcome never reaches a self-backed
		# bag (which would let a host write past it) or a bound resolver (which can't tell the two apart). The
		# game's set_property never comes this way. Patterplay refuses the same write.
		if engine.host_read_only(scope, name):
			return {"error": "'@%s.%s' is read-only (writable: false)" % [scope, name]}
		return {"kind": "host", "target": target, "scope": scope, "name": name, "path": "%s.%s" % [scope, name]}
	match scope:
		"story":
			return _plan_bag(engine, stores, target, "story", null, name, "story.%s" % name)
		"box":
			return _plan_bag(engine, stores, target, "box", entry["box"]["id"], name,
				"%s.%s" % [Addresses.address_of(engine, "box", entry["box"]["id"]), name])
		"deck":
			return _plan_bag(engine, stores, target, "deck", entry["deck"]["id"], name,
				"%s.%s" % [Addresses.address_of(engine, "deck", entry["deck"]["id"]), name])
		"hand":
			# A composed @hand name writes back to where it came from. A chosen tag or a criterion is a tag's
			# name, not state, so it can't be written.
			var source = hand_env["sources"].get(name)
			if source == null:
				return {"error": "@hand.%s is not composed in this ask" % name}
			if source["kind"] == "criteria":
				return {"error": "@hand.%s is a chosen tag / criteria name and cannot be written" % name}
			return _plan_bag(engine, stores, target, source["kind"], source["id"], name,
				"%s.%s" % [Addresses.address_of(engine, source["kind"], source["id"]), name])
	# Another engine's game-wide scope (`@patter.x`): a card may write it, and the registry keeps that engine's
	# rules. A read-only property is refused as the write lands, and the play then puts back what it had
	# written. This is the story writing, so it isn't flagged as the host.
	if engine._registry.has(scope):
		return {"kind": "scope", "target": target, "scope": scope, "name": name, "path": "%s.%s" % [scope, name]}
	if engine._external_scopes.has(scope):
		return {"error": "@%s.%s cannot be written: no engine on this registry registered @%s" % [scope, name, scope]}
	return {"error": 'bad change target scope "@%s"' % scope}


## The bag that declares one change's name: the flow's own when the property is per flow, the shared one when
## it's shared. Refused when no bag declares it or its declaration is `writable: false`: the kernel would refuse
## that as it lands, with the same words, but by then other writes would have landed.
static func _plan_bag(engine, stores: Dictionary, target: String, kind: String, owner_id, name: String, path: String) -> Dictionary:
	var own = stores["story"] if kind == "story" else stores[kind].get(owner_id)
	var shared = engine._shared["story"] if kind == "story" else engine._shared[kind].get(owner_id)
	var bag = null
	if own != null and (own as StoryletPropertyBag).get_value(name) != null:
		bag = own
	elif shared != null and (shared as StoryletPropertyBag).get_value(name) != null:
		bag = shared
	if bag == null:
		return {"error": 'no property at "%s"' % path}
	for d in (bag as StoryletPropertyBag).declarations():
		if d.get("name") == name and d.get("writable", true) == false:
			return {"error": "'%s' is read-only" % name}
	return {"kind": "bag", "target": target, "bag": bag, "name": name, "path": path}


## Land one planned change, as the story, so the bag's subscribers hear it: {"prev"?} (the value it replaced,
## for the log's "0 -> 1") or {"error": message}.
static func land_write(engine, plan: Dictionary, value) -> Dictionary:
	var prev = null
	var refused := ""
	match plan["kind"]:
		"host":
			prev = engine.host_get(plan["scope"], plan["name"])
			refused = engine.host_set(plan["scope"], plan["name"], value)
		"bag":
			var change: Dictionary = (plan["bag"] as StoryletPropertyBag).set_value(plan["name"], value)
			if change.has("error"):
				refused = str(change["error"])
			prev = change.get("prev")
		"scope":
			prev = engine._registry.get_value(plan["scope"], plan["name"])
			refused = engine._registry.set_value(plan["scope"], plan["name"], value)
	if refused != "":
		return {"error": refused}
	return {} if prev == null else {"prev": prev}


## Put back what one landed change replaced, when a LATER change in the same play was refused as it landed
## (another engine's read-only property, or a host resolver that refuses). Silently and as the host, since
## this is the engine undoing itself, not the story writing.
static func undo_write(engine, plan: Dictionary, prev) -> void:
	if prev == null:
		return
	match plan["kind"]:
		"host":
			engine.host_set(plan["scope"], plan["name"], prev, true)
		"bag":
			(plan["bag"] as StoryletPropertyBag).set_value(plan["name"], prev, {"silent": true, "reason": "play refused", "host": true})
		"scope":
			engine._registry.set_value(plan["scope"], plan["name"], prev, {"host": true})
