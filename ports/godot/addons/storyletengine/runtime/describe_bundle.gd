@tool   # editor-reachable: the bundle inspector plugin resolves bundles in the
        # editor, where a non-tool script loads as a placeholder
# The bundle inspector's runtime half: what a game may call, read from a compiled bundle alone. The JS
# runtime's describe.ts.
#
# A BUNDLE-level API, deliberately not a flow method: it answers the integrator's question, "I dropped a
# .storyletsc into my project, what may my game code call?", with no flow, no state and no game running.
# Hands are what deal() takes, tag groups and tags are what peek() criteria are drawn from, and declared
# properties are what expressions read and a host may set. Card lists are left out on purpose: cards are the
# engine's business, and counts are the orientation an integrator needs.
#
# Everything is in bundle order, so the description is the same every time and two runtimes give the same
# rows in the same sequence. The property scopes are the static twin of StoryletFlow.list_properties(): the
# same bags, in the same order, before anything exists (a hand made from a template carries its template's
# declarations, as the flow's hand bags do).
#
# Dictionary keys are camelCase, as list_boxes() and list_properties() rows are: they mirror the bundle's own
# JSON.
class_name StoryletBundleInspector

## The scope kinds a declaration block can belong to. A tag's declarations make up @hand for any ask that binds
## the tag.
const SCOPE_WORLD := "world"
## A host scope other than @world (`@player`), its token the "owner".
const SCOPE_HOST := "host"
const SCOPE_STORY := "story"
const SCOPE_BOX := "box"
const SCOPE_DECK := "deck"
const SCOPE_HAND := "hand"
const SCOPE_TAG := "tag"


## Describe a compiled bundle: the callable surface of an imported asset, no flow required. Bundle order
## throughout; the same shape every runtime returns.
##
## Returns {
##   "identity": {"schema", "project", "version", "hash", "metadata"},
##   "totals": {"boxes", "decks", "cards", "hands", "templates", "tagGroups"},
##   "boxes": [{"gameId", "title"?, "usesMap"?: true (on the project map),
##              "ranking": {"specificity"},
##              "turn"?: {"seconds"?} (the game moves its clock: with seconds a
##                         timed box; without, a calendar or any beat),
##              "durableCards"?: int (cards whose never-spend outlives a run),
##              "tagGroups": [{"gameId", "tags": [gameId]}] (the box's OWN groups),
##              "counts": {"decks", "cards", "hands", "templates", "tagGroups"}}],
##   "hands": [{"gameId", "title"?, "box", "slots" (INF = unbounded), "template"?,
##              "movable"?: [{"group", "from"}]}],
##   "properties": [{"scope", "owner", "opaque"?: true (a host scope that
##                   declares no names, so takes any), "box"?, "group"?,
##                   "properties": [{"name", "type", "default", "values"?,
##                                   "durable"? (true only), "purpose"?}]}],
##   "map"?: {"group", "tags": [gameId], "boxes": [gameId], "zones", "backgrounds",
##            "sites": {boxGameId: int}} (absent when the bundle has no project map),
## }
##
## "properties" lists the host scopes in bundle order (world, and any others such as player, each "host" with
## its token the "owner"), story, then per box: the box, its decks, its hands, its tags; then the project map's
## zones, once. World and story always show, so their absence reads as "this bundle declares none" (an
## undeclared world shows first, empty).
##
## A zone of the project map is a "tag" scope with "group" and NO "box": it belongs to none. totals.tagGroups
## counts the project map's group once.
static func describe_bundle(bundle: Dictionary) -> Dictionary:
	var content: Dictionary = bundle.get("content", {})
	var identity := {
		"schema": str(bundle.get("schema", "")),
		"project": str(content.get("project", "")),
		"version": str(content.get("version", "")),
		"hash": str(content.get("hash", "")),
		"metadata": str(bundle.get("metadata", "full")),
	}
	var totals := {
		"boxes": 0, "decks": 0, "cards": 0, "hands": 0, "templates": 0, "tagGroups": 0,
	}
	var boxes: Array = []
	var hands: Array = []
	var properties := _host_and_story_scopes(bundle)
	for box in bundle.get("boxes", []):
		var summary := _box_summary(box)
		boxes.append(summary)
		var counts: Dictionary = summary["counts"]
		totals["boxes"] += 1
		for key in ["decks", "cards", "hands", "templates", "tagGroups"]:
			totals[key] += counts[key]
		for hand in box.get("hands", []):
			hands.append(_hand_summary(bundle, box, hand))
		_property_scopes(properties, box)
	var out := {
		"identity": identity,
		"totals": totals,
		"boxes": boxes,
		"hands": hands,
		"properties": properties,
	}
	var map = bundle.get("map")
	if map is Dictionary:
		out["map"] = _map_summary(bundle, map, properties)
		totals["tagGroups"] += 1
	return out


# The host scopes in bundle order, an undeclared world first, then story: always there, so an empty one reads
# as "this bundle declares none".
static func _host_and_story_scopes(bundle: Dictionary) -> Array:
	var properties: Array = []
	var hosts := StoryletBundle.host_scopes(bundle)
	var has_world := false
	for h in hosts:
		has_world = has_world or str(h.get("token", "")) == SCOPE_WORLD
	if not has_world:
		properties.append({"scope": SCOPE_WORLD, "owner": "", "properties": []})
	for h in hosts:
		var token := str(h.get("token", ""))
		var row := {"scope": SCOPE_WORLD, "owner": ""} if token == SCOPE_WORLD else {"scope": SCOPE_HOST, "owner": token}
		var decls = h.get("declarations")
		if not (decls is Array):
			row["opaque"] = true
		row["properties"] = _summarise(decls if decls is Array else [])
		properties.append(row)
	properties.append({"scope": SCOPE_STORY, "owner": "",
		"properties": _summarise(bundle.get("story", {}).get("properties", []))})
	return properties


# One box's row, counts and all.
static func _box_summary(box: Dictionary) -> Dictionary:
	var decks: Array = box.get("decks", [])
	var groups: Array = box.get("tagGroups", [])
	var cards := 0
	# Durable cards: the card's own flag, else its deck's, the same inheritance `shared` has. What a server must
	# carry over from one run to the next.
	var durable_cards := 0
	for deck in decks:
		cards += (deck.get("cards", []) as Array).size()
		for card in deck.get("cards", []):
			var flag: Variant = card.get("durable", deck.get("durable"))
			if flag is bool and bool(flag):
				durable_cards += 1
	var tag_groups: Array = []
	for group in groups:
		var tags: Array = []
		for tag in group.get("tags", []):
			tags.append(StoryletBundle.effective_game_id(tag))
		tag_groups.append({"gameId": StoryletBundle.effective_game_id(group), "tags": tags})
	var summary := {"gameId": StoryletBundle.effective_game_id(box)}
	if box.has("title"):
		summary["title"] = str(box["title"])
	# On the project map: the box may name the map's group in peek criteria beside its own "tagGroups", which
	# list the box's OWN groups only. Absent is "not on the map".
	if box.get("usesMap", false) == true:
		summary["usesMap"] = true
	summary["ranking"] = {"specificity": bool(box.get("ranking", {}).get("specificity", true))}
	# Present when the game moves the box's clock: on a timed box, how long one of its turns lasts, and empty on
	# a box the game ticks on its own beat (a calendar), so an integrator knows which boxes their game must tick.
	# Absent is the ordinary box, whose turn is a play.
	if box.has("turn"):
		var turn: Dictionary = box["turn"]
		summary["turn"] = {"seconds": float(turn["seconds"])} if turn.has("seconds") else {}
	# Only when there are any: a box whose cards all come back with the run has nothing to carry over, and the
	# zero would be noise on every ordinary box.
	if durable_cards > 0:
		summary["durableCards"] = durable_cards
	summary["tagGroups"] = tag_groups
	summary["counts"] = {
		"decks": decks.size(),
		"cards": cards,
		"hands": (box.get("hands", []) as Array).size(),
		"templates": (box.get("handTemplates", []) as Array).size(),
		"tagGroups": groups.size(),
	}
	return summary


# One hand's row.
static func _hand_summary(bundle: Dictionary, box: Dictionary, hand: Dictionary) -> Dictionary:
	var template = _template_of(hand, box.get("handTemplates", []))
	var row := {"gameId": StoryletBundle.effective_game_id(hand)}
	if hand.has("title"):
		row["title"] = str(hand["title"])
	row["box"] = StoryletBundle.effective_game_id(box)
	row["slots"] = _hand_slots(hand, template)
	if template != null:
		row["template"] = StoryletBundle.effective_game_id(template)
	var movable := _movable_holes(hand, StoryletBundle.groups_of_box(bundle, box))
	if not movable.is_empty():
		row["movable"] = movable
	return row


# One box's property scopes, in the flow's bag order: the box, its decks, its hands, its tags. Empty
# declaration blocks are left out, since there's nothing to read or set.
static func _property_scopes(properties: Array, box: Dictionary) -> void:
	var box_game_id := StoryletBundle.effective_game_id(box)
	var templates: Array = box.get("handTemplates", [])
	_push(properties, SCOPE_BOX, box_game_id, box_game_id, "", box.get("properties", []))
	for deck in box.get("decks", []):
		_push(properties, SCOPE_DECK, StoryletBundle.effective_game_id(deck), box_game_id, "",
			deck.get("properties", []))
	for hand in box.get("hands", []):
		_push(properties, SCOPE_HAND, StoryletBundle.effective_game_id(hand), box_game_id, "",
			_hand_decls(hand, templates))
	for group in box.get("tagGroups", []):
		var group_game_id := StoryletBundle.effective_game_id(group)
		for tag in group.get("tags", []):
			_push(properties, SCOPE_TAG, StoryletBundle.effective_game_id(tag), box_game_id,
				group_game_id, tag.get("properties", []))


# The project map. Its zones' property scopes go in ONCE, after every box, whichever boxes use them, in the
# order the engine builds its value bags: each a "tag" scope with no "box", because a zone belongs to none.
# Then the summary: the group, which boxes are on it, and how much geometry the bundle carries. The geometry
# is payload nothing in the engine reads, which is exactly why the inspector has to say it's there; a game that
# wants the polygons reads bundle["map"]["geometry"] directly. The counts are zero when the build didn't ask for
# geometry; the group is there regardless, because hands and cards reference it.
static func _map_summary(bundle: Dictionary, map: Dictionary, properties: Array) -> Dictionary:
	var map_group: Dictionary = map.get("group", {})
	var map_game_id := StoryletBundle.effective_game_id(map_group)
	var zone_names: Array = []
	for tag in map_group.get("tags", []):
		zone_names.append(StoryletBundle.effective_game_id(tag))
		_push(properties, SCOPE_TAG, StoryletBundle.effective_game_id(tag), "",
			map_game_id, tag.get("properties", []))
	var on_map: Array = []
	for box in bundle.get("boxes", []):
		if box.get("usesMap", false) == true:
			on_map.append(StoryletBundle.effective_game_id(box))
	var geometry: Dictionary = map.get("geometry", {})
	# Placed hands per box: where the kiosks stand. Only boxes with a site have a key.
	var sites := {}
	var by_box: Dictionary = geometry.get("sites", {})
	for box_game_id in by_box:
		sites[str(box_game_id)] = (by_box[box_game_id] as Array).size()
	return {
		"group": map_game_id,
		"tags": zone_names,
		"boxes": on_map,
		"zones": (geometry.get("zones", []) as Array).size(),
		"backgrounds": (geometry.get("backgrounds", []) as Array).size(),
		"sites": sites,
	}


## The slot cap as the inspectors show it ("unbounded" for the uncapped hand).
static func slots_label(slots: float) -> String:
	return "unbounded" if is_inf(slots) else StoryletValues.js_number(slots)


## The scope label a declaration block files under ("world", "box box",
## "tag docks (zone)").
static func scope_label(scope: Dictionary) -> String:
	var kind := str(scope.get("scope", ""))
	if kind == SCOPE_WORLD or kind == SCOPE_STORY:
		return kind
	var group := str(scope.get("group", ""))
	var suffix := "" if group == "" else " (%s)" % group
	return "%s %s%s" % [kind, str(scope.get("owner", "")), suffix]


## "name: type = default", plus enum or flags options where declared, plus "(durable)" where the value
## outlives a run. Nothing is added for the ordinary run-scoped property: that's what a property is.
static func property_label(p: Dictionary) -> String:
	var values = p.get("values")
	var options := ""
	if values is Array and (values as Array).size() > 0:
		options = " [%s]" % ", ".join((values as Array).map(func(v): return str(v)))
	var durable := " (durable)" if p.get("durable") == true else ""
	return "%s: %s = %s%s%s" % [
		str(p.get("name", "")), str(p.get("type", "")),
		StoryletValues.show(p.get("default")), options, durable,
	]


static func _summarise(decls: Variant) -> Array:
	var rows: Array = []
	if not (decls is Array):
		return rows
	for decl in decls:
		var row := {
			"name": str(decl.get("name", "")),
			"type": str(decl.get("type", "")),
			"default": decl.get("default"),
		}
		if decl.has("values"):
			row["values"] = decl["values"]
		# Declared DURABLE: the value outlives a run, and a server carries it over. Carried only when true; absent
		# is run-scoped.
		if decl.get("durable") == true:
			row["durable"] = true
		if decl.has("purpose"):
			row["purpose"] = str(decl["purpose"])
		rows.append(row)
	return rows


static func _push(out: Array, scope: String, owner: String, box: String, group: String,
		decls: Variant) -> void:
	if not (decls is Array) or (decls as Array).is_empty():
		return
	# A zone of the project map passes no box: it belongs to none.
	var row := {"scope": scope, "owner": owner}
	if box != "":
		row["box"] = box
	if group != "":
		row["group"] = group
	row["properties"] = _summarise(decls)
	out.append(row)


static func _template_of(hand: Dictionary, templates: Array) -> Variant:
	if not hand.has("template"):
		return null
	for t in templates:
		if t.get("id") == hand["template"]:
			return t
	return null


## A hand's declared @hand state: a hand made from a template has its template's declarations, and a
## standalone hand declares its own, the rule the flow's hand bags are built on.
static func _hand_decls(hand: Dictionary, templates: Array) -> Variant:
	if hand.has("template"):
		var template = _template_of(hand, templates)
		return template.get("properties", []) if template != null else []
	return hand.get("properties", [])


## The hand's movable holes, in the bundle's own key order: every `chosen` or rule-binding value that's a
## property reference rather than a tag. Absent from the row when there are none, which is the ordinary case;
## it's the one thing about a hand its name can't say, because writing that property MOVES the hand and
## set_property is the whole verb. `groups` is what the engine resolves the group in: the box's own groups
## and, for a box on the project map, the map's group, so a roaming character whose hole names a zone is
## reported rather than lost.
static func _movable_holes(hand: Dictionary, groups: Array) -> Array:
	var filled: Dictionary = hand.get("chosen", {}) if hand.has("template") \
		else (hand.get("rule", {}) as Dictionary).get("bindings", {})
	var holes := []
	for group_id in filled:
		var value := str(filled[group_id])
		if not StoryletBundle.is_hole_ref(value):
			continue
		var group = null
		for g in groups:
			if g.get("id") == group_id:
				group = g
				break
		if group == null:
			continue
		holes.append({"group": StoryletBundle.effective_game_id(group), "from": value})
	return holes


## The effective slot cap, resolved the way the flow resolves capacity: the
## hand's override, else the template's or rule's, else unbounded (INF).
static func _hand_slots(hand: Dictionary, template: Variant) -> float:
	# The hand's own override first: a count or "unbounded", as on a template or a rule.
	var declared = hand.get("slots")
	if declared != null:
		pass  # the override stands
	elif hand.has("template"):
		if template != null:
			declared = template.get("slots")
	else:
		declared = hand.get("rule", {}).get("slots")
	if declared == null or (declared is String and declared == "unbounded"):
		return INF
	return float(declared)
