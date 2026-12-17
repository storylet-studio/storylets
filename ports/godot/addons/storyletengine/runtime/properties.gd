@tool   # editor-reachable alongside the engine
# Properties: which side of the sharing flag a declaration falls on, the bags each side is built from, and
# checking a game's own write. Every scope but `@story` has owners (a box, a deck, a hand, a tag), and each
# owner has a bag on each side; addresses.gd names those owners. No class_name: the engine and its flows
# preload it.
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")

## The four owned property scopes, the ones whose address carries an owner segment, in the order their bags
## register. `story` has no owner, and the host scopes are the game's.
const OWNED_KINDS := ["box", "deck", "hand", "value"]


## The sharing default per scope. `@story` holds the playthrough family's globals, so it's shared; the
## narrower scopes are about places, so they're per flow, and "this flow's danger in the docks" stays
## expressible. A declaration's `shared` flag overrides the default.
static func is_shared(scope: String, decl: Dictionary) -> bool:
	if decl.has("shared"):
		return bool(decl["shared"])
	return scope == "story"


## The declarations on one side of the sharing flag, in bundle order.
static func half(scope: String, decls: Array, shared: bool) -> Array:
	var out: Array = []
	for d in decls:
		if is_shared(scope, d) == shared:
			out.append(d)
	return out


## A bag over one owner's declarations. `path_prefix` carries its own separator, so the bag addresses its
## own rows ("story.gold", "deck.tavern.drawn").
static func bag_from_decls(decls: Array, path_prefix: String) -> StoryletPropertyBag:
	return StoryletPropertyBag.new(decls, {
		"normalise": identity(),
		"path_prefix": path_prefix,
	})


## Identity name normalisation: property names are case-significant as authored. A method Callable, never a
## lambda: the registry keeps it for as long as the scope is registered, and a game's registry can outlive
## this script. In Godot's .NET build a lambda freed after its script aborts the process on quit
## (godotengine/godot#122532, fixed for 4.8); a method Callable has nothing to free.
static func identity() -> Callable:
	return _identity_name


static func _identity_name(n: String) -> String:
	return n


## A property path as the game may write it, Patterplay's form as well as this engine's: one leading `@` is
## dropped, and a bare `@gold` is the story's, as it is in an expression. Anything else passes through.
static func property_path(path: String) -> String:
	if not path.begins_with("@"): return path
	var rest := path.substr(1)
	return rest if rest.contains(".") else "story." + rest


## A hand's declarations: a template instance inherits its template's, a standalone hand declares its own.
## Only asked once every template is indexed, so an unknown template has none.
static func hand_decls(engine, hand: Dictionary) -> Array:
	if hand.has("template"):
		var known = engine._templates_by_id.get(hand["template"])
		return known.get("properties", []) if known != null else []
	return hand.get("properties", [])


## One side's declarations, in bundle order: {"story": Array, "box"/"deck"/"hand"/"value": {owner id:
## Array}}. A bundle's declarations never change, so the engine builds both sides once: each flow builds its
## bags from the per-flow side, and a load report asks either side what it declares without building a bag.
## The project map's zones come once, after every box's tags: a zone is one bag per side, whichever boxes'
## hands are dealt to it.
static func build_decl_set(engine, shared: bool) -> Dictionary:
	var bundle: Dictionary = engine._bundle
	var out := {"story": half("story", bundle["story"].get("properties", []), shared),
		"box": {}, "deck": {}, "hand": {}, "value": {}}
	for box in bundle["boxes"]:
		out["box"][box["id"]] = half("box", box.get("properties", []), shared)
		for deck in box["decks"]:
			out["deck"][deck["id"]] = half("deck", deck.get("properties", []), shared)
		for hand in box["hands"]:
			out["hand"][hand["id"]] = half("hand", hand_decls(engine, hand), shared)
	for group in StoryletBundle.all_tag_groups(bundle):
		for tag in group["tags"]:
			out["value"][tag["id"]] = half("value", tag.get("properties", []), shared)
	return out


## One side's bags, built from that side's declarations: {"story": bag, "box"/"deck"/"hand"/"value": {owner
## id: bag}}. The bags are KEYED by internal id and ADDRESSED by gameId (see addresses.gd).
static func build_partition(engine, decls: Dictionary) -> Dictionary:
	var out := {"story": bag_from_decls(decls["story"], "story."), "box": {}, "deck": {}, "hand": {}, "value": {}}
	for kind in OWNED_KINDS:
		for owner_id in decls[kind]:
			out[kind][owner_id] = bag_from_decls(decls[kind][owner_id], Addresses.address_of(engine, kind, owner_id) + ".")
	return out


## One side's values, bag by bag, as a save carries them.
static func partition_values(p: Dictionary) -> Dictionary:
	var out := {"story": (p["story"] as StoryletPropertyBag).save(), "box": {}, "deck": {}, "hand": {}, "value": {}}
	for kind in OWNED_KINDS:
		for id in p[kind]:
			out[kind][id] = (p[kind][id] as StoryletPropertyBag).save()
	return out


## Lay saved values over a side's fresh defaults. A key whose owner or declaration has gone is dropped, and a
## newly declared property keeps its default.
static func load_partition(p: Dictionary, values: Dictionary) -> void:
	(p["story"] as StoryletPropertyBag).load(values.get("story", {}))
	for kind in OWNED_KINDS:
		var kept: Dictionary = values.get(kind, {})
		for owner_id in kept:
			var bag = p[kind].get(owner_id)
			if bag != null:
				(bag as StoryletPropertyBag).load(kept[owner_id])


## Why a host write of `value` to `path` doesn't fit what the content declared, or "" when it does: a string
## for a number, a value an enum or a quality doesn't list, a flag a flags property doesn't, or a name the
## content never declared in a host scope it declares. The rule is the kernel's value_fits, the one a load
## checks saved values with, so a value the game may set is exactly one a save may carry. An opaque host
## scope declares no names, so any name and value in it is the game's. Another engine's scope ("patter.x") is
## that engine's to check. The caller has resolved the path already, so an owner segment that names nothing
## is its refusal, not this one's.
static func host_write_refusal(engine, path: String, value) -> String:
	var parts := path.split(".")
	var decl = null
	if parts.size() == 2 and engine._host_scopes.has(parts[0]):
		var spec: Dictionary = engine._host_scopes[parts[0]]["spec"]
		if not spec.has("declarations") or spec["declarations"] == null:
			return ""
		var name := parts[1]
		var decls: Array = spec["declarations"]
		for d in decls:
			if str(d["name"]) == name:
				decl = d
				break
		if decl == null:
			for d in decls:
				if str(d["name"]).to_lower() == name.to_lower():
					decl = d
					break
		if decl == null:
			return 'no property at "%s": the content declares no @%s.%s' % [path, parts[0], name]
	elif parts.size() == 2 and parts[0] == "story":
		decl = _decl_named(engine._shared_decls["story"], parts[1])
		if decl == null:
			decl = _decl_named(engine._flow_decls["story"], parts[1])
	elif parts.size() == 3 and OWNED_KINDS.has(parts[0]):
		var owner := Addresses.resolve_owner(engine, parts[0], parts[1])
		if not owner.has("id"):
			return ""
		decl = _decl_named((engine._shared_decls[parts[0]] as Dictionary).get(owner["id"], []), parts[2])
		if decl == null:
			decl = _decl_named((engine._flow_decls[parts[0]] as Dictionary).get(owner["id"], []), parts[2])
	if decl == null:
		return ""
	# An enum whose own default is "" (none chosen, what an editor writes for "(none)") takes "" back, so a
	# game can put its default back.
	var none_chosen: bool = str(decl.get("type", "")) == "enum" and decl.get("default") is String and str(decl["default"]) == ""
	if not StoryletPropertyBag.value_fits(decl, value, none_chosen):
		return '"%s" takes %s; %s doesn\'t fit' % [path, _takes(decl), _js_json(value)]
	return ""


static func _decl_named(decls: Array, name: String) -> Variant:
	for d in decls:
		if str(d["name"]) == name:
			return d
	return null


## What a declared property takes, in words, for a refused host write.
static func _takes(decl: Dictionary) -> String:
	var quoted := func(xs) -> String:
		var out: Array[String] = []
		for x in (xs if xs is Array else []):
			out.append(JSON.stringify(str(x)))
		return ", ".join(out)
	match str(decl.get("type", "")):
		"number":
			return "a number"
		"boolean":
			return "true or false"
		"enum":
			return "one of %s" % quoted.call(decl.get("values"))
		"flags":
			var values = decl.get("values")
			if values is Array and not (values as Array).is_empty():
				return "a list of flags from %s" % quoted.call(values)
			return "a list of flags"
		"quality":
			return "one of its stages %s" % quoted.call(decl.get("stages"))
	return "text"


## A value as JavaScript's JSON.stringify writes it, for a refusal that quotes what the game handed over: a
## whole number with no ".0", a string quoted, a list with no spaces.
static func _js_json(value) -> String:
	if value == null:
		return "null"
	if value is bool:
		return "true" if value else "false"
	if value is int or value is float:
		var n := float(value)
		return "null" if is_nan(n) or is_inf(n) else StoryletValues.js_number(n)
	if value is String or value is StringName:
		return JSON.stringify(str(value))
	if value is Array or value is PackedStringArray:
		var items: Array[String] = []
		for item in value:
			items.append(_js_json(item))
		return "[" + ",".join(items) + "]"
	if value is Dictionary:
		var fields: Array[String] = []
		for key in value:
			fields.append(JSON.stringify(str(key)) + ":" + _js_json(value[key]))
		return "{" + ",".join(fields) + "}"
	return JSON.stringify(str(value))
