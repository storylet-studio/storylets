@tool   # editor-reachable alongside the engine
# Checking what a game hands the engine before anything reads it: the options, a bundle at construction, and a
# save before a load. Each refusal says what's wrong, so a game never sees a script error from deep inside.
# No class_name: the engine preloads it.
extends RefCounted

## Every key create's options take. Another is reported ("setup") and ignored: the options are an untyped
## Dictionary, so a mistyped or retired key would otherwise be ignored in silence. JS's ENGINE_OPTIONS,
## Patterplay's spelling.
const CREATE_OPTION_KEYS := ["seed", "log", "host_scopes", "registry", "on_replaced_flow", "on_error", "on_refit"]


## What is wrong with create's options, or "" when nothing is. A key it doesn't take isn't wrong here: the
## engine reports it as set-up (option_setup).
static func options_error(opts: Dictionary) -> String:
	if opts.has("log"):
		var log_opt = opts["log"]
		if not (log_opt is bool) and not (log_opt is Dictionary):
			return "log option must be a bool or {\"cap\": int}"
		if log_opt is Dictionary:
			for key in log_opt:
				if key != "cap":
					return 'unknown log option key "%s"' % key
	if opts.get("host_scopes") != null:
		var bound = opts["host_scopes"]
		if not (bound is Dictionary):
			return 'host_scopes option must be {token: {"get": Callable, "set": Callable?}}'
		for token in bound:
			var r = bound[token]
			if r == null:
				continue
			if not (token is String or token is StringName) or not (r is Dictionary) or not (r.get("get") is Callable) \
					or (r.get("set") != null and not (r["set"] is Callable)):
				return 'host_scopes["%s"] must be {"get": Callable, "set": Callable?}' % str(token)
	if opts.has("registry") and not is_registry(opts["registry"]):
		return "registry option must be a scope registry (StoryletScopeRegistry, or any copy of the shared one)"
	if opts.get("on_error") != null and not (opts["on_error"] is Callable):
		return "on_error option must be a Callable(error: Dictionary)"
	if opts.get("on_refit") != null and not (opts["on_refit"] is Callable):
		return "on_refit option must be a Callable(misfits: Array)"
	return ""


## The set-up report for each option key the engine doesn't take, [node, message] each: the retired "world"
## says how to bind the scope now.
static func option_setup(opts: Dictionary) -> Array:
	var out: Array = []
	for key in opts:
		if CREATE_OPTION_KEYS.has(key):
			continue
		out.append([str(key), ('the engine option "world" has gone: bind the scope as "host_scopes": {"world": ...}'
			if str(key) == "world" else '"%s" isn\'t an engine option, so it\'s ignored' % key)])
	return out


## Duck-typed, because a combined game may hand over the registry another addon's shim built: the same shared
## source under another class name.
static func is_registry(r) -> bool:
	return r is Object and r.has_method("mount_owned") and r.has_method("discard_parked") \
		and r.has_method("define_foreign") and r.has_method("to_eval_context")


## Why the engine can't read `bundle` faithfully, or "" when it can. One message naming every problem found,
## each naming the box and the group or tag at fault; the schema tag is checked alone and first.
##
## The compiler refuses all of these first. The engine checks again because it can't tell a hand-built or
## stale bundle from a compiled one, and the alternative is a game that half works: a hand whose bound group is
## looked up in the wrong place comes back empty, and an old runtime given a map bundle deals plausibly while
## every zone value is missing. Only what would make the engine's OWN resolution ambiguous or wrong is refused
## here; the compiler's bundle-wide group-name rule is stricter.
static func unreadable_bundle_error(bundle) -> String:
	# Not an object at all (create(null), a bundle file read as text): said plainly, rather than as whichever
	# part the engine reached for first.
	if not (bundle is Dictionary):
		return "not a Storylets bundle: expected an object, got %s" % describe_input(bundle)
	# The schema tag, alone and first: a bundle of a schema this runtime doesn't know may have none of the
	# shape the rest reads.
	var schema_refused := StoryletBundle.schema_error(bundle)
	if schema_refused != "":
		return schema_refused
	var missing := _bundle_shape_problems(bundle)
	if not missing.is_empty():
		return "not a complete Storylets bundle: " + "; ".join(missing)
	var problems := _map_problems(bundle)
	if problems.is_empty():
		return ""
	return "bundle refused: " + "; ".join(problems)


## What a refused input was, for the message, as the reference says it: "null", "an array", "a string", "a
## number", "a boolean".
static func describe_input(value) -> String:
	if value == null:
		return "null"
	if value is Array:
		return "an array"
	if value is String or value is StringName:
		return "a string"
	if value is bool:
		return "a boolean"
	if value is int or value is float:
		return "a number"
	return "a " + type_string(typeof(value))


## The parts every bundle of a known schema has, each named with what it should be; empty when they're all
## there. A bundle missing one is cut short or hand-built, and would fail later as a script error.
static func _bundle_shape_problems(bundle: Dictionary) -> Array[String]:
	var problems: Array[String] = []
	if not (bundle.get("content") is Dictionary):
		problems.append("no content")
	if not (bundle.get("settings") is Dictionary):
		problems.append("no settings")
	# Older bundles have a `world` block; the current schema declares the game's scopes in `scopeRegistry`,
	# absent when the project declares none.
	var scopes: Array = ["story"] if bundle.get("schema") == StoryletBundle.BUNDLE_SCHEMA else ["story", "world"]
	for scope in scopes:
		var part = bundle.get(scope)
		if not (part is Dictionary) or not ((part as Dictionary).get("properties") is Array):
			problems.append("no %s properties" % scope)
	if bundle.has("scopeRegistry"):
		var registry = bundle["scopeRegistry"]
		if not (registry is Dictionary) or not ((registry as Dictionary).get("scopes") is Array):
			problems.append("no host scopes in its scopeRegistry")
	if not (bundle.get("boxes") is Array):
		problems.append("no boxes")
	return problems


## What breaks the project map's rules: a map group with the reserved name, a zone sharing a box tag's name,
## and a box using the map wrongly or naming it without being on it. In that order, so every runtime lists the
## same problems the same way.
static func _map_problems(bundle: Dictionary) -> Array[String]:
	var problems: Array[String] = []
	var map = bundle.get("map")
	var group = map["group"] if map is Dictionary else null
	var map_name := StoryletBundle.effective_game_id(group) if group != null else ""
	if group != null and map_name == StoryletBundle.PLACE_GROUP:
		problems.append('the project map\'s tag group is called "%s", which is reserved for a box\'s own hands' % StoryletBundle.PLACE_GROUP)
	if group != null:
		problems.append_array(_zone_clashes(bundle, group))
	for box in bundle.get("boxes", []):
		problems.append_array(_box_map_problems(box, group, map_name))
	return problems


## A zone's address has no box-qualified form to fall back on, so a box tag anywhere with a zone's name makes
## "value.<zone>.<name>" name two things. The first box and group in bundle order is the one named.
static func _zone_clashes(bundle: Dictionary, group: Dictionary) -> Array[String]:
	var box_tags: Dictionary = {}
	for box in bundle.get("boxes", []):
		for g in box.get("tagGroups", []):
			for tag in g.get("tags", []):
				var game_id := StoryletBundle.effective_game_id(tag)
				if not box_tags.has(game_id):
					box_tags[game_id] = {"box": StoryletBundle.effective_game_id(box), "group": StoryletBundle.effective_game_id(g)}
	var problems: Array[String] = []
	for tag in group.get("tags", []):
		var zone := StoryletBundle.effective_game_id(tag)
		var clash = box_tags.get(zone)
		if clash != null:
			problems.append('the project map\'s zone "%s" has the name of tag "%s" in box "%s", group "%s", so "value.%s.<name>" would name two things' \
				% [zone, zone, clash["box"], clash["group"], zone])
	return problems


## A box on the map sees one namespace, so it mustn't declare a group with the map's name. A box NOT on the
## map mustn't reference the map's group by any route: a card's tags, a template's bindings or choices, a
## hand's chosen tags or a rule's bindings, by the group's id as written.
static func _box_map_problems(box: Dictionary, group, map_name: String) -> Array[String]:
	var problems: Array[String] = []
	var box_name := StoryletBundle.effective_game_id(box)
	if box.get("usesMap", false) == true:
		if group == null:
			problems.append('box "%s" uses the project map, but the bundle has no map' % box_name)
			return problems
		for g in box.get("tagGroups", []):
			if StoryletBundle.effective_game_id(g) == map_name:
				problems.append('box "%s" uses the project map and declares its own tag group "%s", the map\'s name' % [box_name, map_name])
				break
		return problems
	if group == null:
		return problems
	var map_id: String = group["id"]
	var where: Array[String] = []
	for deck in box.get("decks", []):
		for card in deck.get("cards", []):
			if (card.get("tags", {}) as Dictionary).has(map_id):
				where.append('card "%s"' % StoryletBundle.effective_game_id(card))
	for template in box.get("handTemplates", []):
		if (template.get("bindings", {}) as Dictionary).has(map_id) or (template.get("chooses", []) as Array).has(map_id):
			where.append('hand template "%s"' % StoryletBundle.effective_game_id(template))
	for hand in box.get("hands", []):
		var rule = hand.get("rule")
		var rule_binds: bool = rule is Dictionary and (rule.get("bindings", {}) as Dictionary).has(map_id)
		if (hand.get("chosen", {}) as Dictionary).has(map_id) or rule_binds:
			where.append('hand "%s"' % StoryletBundle.effective_game_id(hand))
	for w in where:
		problems.append('box "%s" is not on the project map, but %s names the map\'s tag group "%s"' % [box_name, w, map_name])
	return problems


## "" when this runtime can read the envelope, else the refusal, by what's wrong with it, before anything reads
## it: not an object, a schema this runtime doesn't read (version 3; version 2, keyed by internal id; or
## version 1 from before the registry held the properties), or no content.
static func unreadable_save_error(envelope) -> String:
	if not (envelope is Dictionary):
		return "not a Storylets save: expected an object, got %s" % describe_input(envelope)
	var schema = (envelope as Dictionary).get("schema")
	if not (schema is String and StoryletBundle.SAVE_SCHEMAS.has(schema)):
		var said: String = js_text(schema) if (envelope as Dictionary).has("schema") else "undefined"
		return "unsupported save schema: %s (this runtime reads %s, %s and %s)" % [said, StoryletBundle.SAVE_SCHEMA_V1, StoryletBundle.SAVE_SCHEMA_V2, StoryletBundle.SAVE_SCHEMA]
	if not ((envelope as Dictionary).get("content") is Dictionary):
		return "not a complete Storylets save: no content"
	return ""


## A value as JavaScript's String() prints it, for a refusal that quotes a schema or project that isn't a
## string. An absent one is "undefined", which the caller says, since a Dictionary can't tell absent from null
## by value. str() would print null as "<null>" and 42.0 as "42.0".
static func js_text(value) -> String:
	if value == null:
		return "null"
	if value is bool:
		return "true" if value else "false"
	if value is int or value is float:
		return StoryletValues.js_number(float(value))
	if value is String:
		return value
	if value is Array:
		# Array.prototype.join: a null item is empty.
		var parts: Array = []
		for item in (value as Array):
			parts.append("" if item == null else js_text(item))
		return ",".join(PackedStringArray(parts))
	return "[object Object]"
