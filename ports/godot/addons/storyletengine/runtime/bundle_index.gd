@tool   # editor-reachable alongside the engine
# The lookups an engine builds from its bundle as it's constructed: every box, deck, card, hand, template and
# group by id (and by gameId where a game names it), the owner indexes for property addresses, and each scope's
# quality ladders. A bundle never changes under an engine, so all of this is built once, onto the engine's own
# fields. No class_name: the engine preloads it.
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")
const Dealing := preload("res://addons/storyletengine/runtime/dealing.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")


## Index the engine's bundle.
static func index_bundle(engine) -> void:
	var bundle: Dictionary = engine._bundle
	# A tag's gameId is unique only within its group, so the value scope's address segments come from the whole
	# bundle at once, before the walk.
	Addresses.index_value_owners(engine, bundle)
	for box in bundle["boxes"]:
		engine._boxes_by_id[box["id"]] = box
		engine._boxes_by_game_id[StoryletBundle.effective_game_id(box)] = box
		Addresses.index_owner(engine, "box", box)
		for group in box["tagGroups"]:
			engine._groups_by_id[group["id"]] = {"group": group, "box": box}
			if group.get("required", false):
				engine._required_groups[group["id"]] = true
		for deck in box["decks"]:
			Addresses.index_owner(engine, "deck", deck)
			if deck.get("shared", false) == true:
				engine._has_shared = true
			for card in deck["cards"]:
				var entry := {"card": card, "deck": deck, "box": box}
				engine._cards_by_id[card["id"]] = entry
				engine._cards_by_game_id[StoryletBundle.effective_game_id(card)] = entry
				if card.get("shared", false) == true:
					engine._has_shared = true
				if Dealing.card_is_durable(card, deck):
					var side := "shared_cards" if Dealing.card_is_shared(card, bool(deck.get("shared", false))) else "flow_cards"
					(engine._durable[side] as Array).append(entry)
		for template in box["handTemplates"]:
			engine._templates_by_id[template["id"]] = template
		for hand in box["hands"]:
			engine._hands_by_id[hand["id"]] = {"hand": hand, "box": box}
			engine._hands_by_game_id[StoryletBundle.effective_game_id(hand)] = {"hand": hand, "box": box}
			Addresses.index_owner(engine, "hand", hand)
	# The project map's group is indexed by id like any group, so a hand's binding, a filled hole and tag
	# matching need nothing of their own for it. Which boxes may name it is the engine's group_in_box's
	# business, and which may reference it at all was settled by the bundle check.
	var map = bundle.get("map")
	if map is Dictionary:
		var map_group: Dictionary = map["group"]
		engine._groups_by_id[map_group["id"]] = {"group": map_group}
		if map_group.get("required", false):
			engine._required_groups[map_group["id"]] = true


## Each scope's quality ladders, for the evaluator's quality channel: host scopes by token then name, story by
## name, and box, deck, tag and hand by owner id then name. Ladders belong to the declaration, so the sharing
## flag doesn't touch them. Needs the templates indexed first.
static func build_ladders(engine) -> void:
	var grab := func(decls: Array) -> Dictionary:
		var m := {}
		for d in decls:
			if str(d.get("type", "")) == "quality" and d.get("stages") != null:
				m[d["name"]] = d["stages"]
		return m
	var bundle: Dictionary = engine._bundle
	engine._host_ladders = {}
	for spec in StoryletBundle.host_scopes(bundle):
		engine._host_ladders[str(spec.get("token", ""))] = grab.call(spec.get("declarations", []))
	engine._story_ladders = grab.call(bundle.get("story", {}).get("properties", []))
	for box in bundle.get("boxes", []):
		engine._box_ladders[box["id"]] = grab.call(box.get("properties", []))
		for deck in box.get("decks", []):
			engine._deck_ladders[deck["id"]] = grab.call(deck.get("properties", []))
		for group in box.get("tagGroups", []):
			for tag in group.get("tags", []):
				engine._value_ladders[tag["id"]] = grab.call(tag.get("properties", []))
		for hand in box.get("hands", []):
			engine._hand_ladders[hand["id"]] = grab.call(Properties.hand_decls(engine, hand))
	# The zones, once, keyed by tag id like every other tag.
	var map = bundle.get("map")
	if map is Dictionary:
		for tag in map["group"].get("tags", []):
			engine._value_ladders[tag["id"]] = grab.call(tag.get("properties", []))
	var has := not (engine._story_ladders as Dictionary).is_empty()
	for owners in [engine._host_ladders, engine._box_ladders, engine._deck_ladders, engine._value_ladders, engine._hand_ladders]:
		if has:
			break
		for m in (owners as Dictionary).values():
			if not (m as Dictionary).is_empty():
				has = true
				break
	engine._has_qualities = has
