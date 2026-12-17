@tool   # editor-reachable alongside the engine
# Saves against the bundle now loaded: reading a save's keys back to this build's entities, and planning a
# load or a single flow's restore. Planning is pure. It returns the report and the cleaned state, and the
# engine applies that, so a preview and a load can't disagree.
#
# A save names cards, hands and boxes by gameId, as its play log always has: a card deleted and made again
# under the same gameId is the same card to a game, so it keeps its cooldown and its place as well as its play
# count. Older saves name them by internal id, so a saved key is read as a gameId first and an internal id
# second; ids are generated, so the two never collide. No class_name: the engine and its flows preload it.
extends RefCounted

const Dealing := preload("res://addons/storyletengine/runtime/dealing.gd")
const Keys := preload("res://addons/storyletengine/runtime/keys.gd")
const LoadReport := preload("res://addons/storyletengine/runtime/load_report.gd")


## The card entry ({"card", "deck", "box"}) a saved key names, or null.
static func saved_card(engine, key: String) -> Variant:
	var entry = engine._cards_by_game_id.get(key)
	return entry if entry != null else engine._cards_by_id.get(key)


## The hand ({"hand", "box"}) a saved key names, or null.
static func saved_hand(engine, key: String) -> Variant:
	var found = engine._hands_by_game_id.get(key)
	return found if found != null else engine._hands_by_id.get(key)


## The box a saved key names, or null.
static func saved_box(engine, key: String) -> Variant:
	var box = engine._boxes_by_game_id.get(key)
	return box if box != null else engine._boxes_by_id.get(key)


## The gameId a save names a card by, or the id itself for a card the build no longer has, which is all there
## is to name it by.
static func card_key(engine, id: String) -> String:
	var entry = engine._cards_by_id.get(id)
	return StoryletBundle.effective_game_id(entry["card"]) if entry != null else id


## The gameId a save names a hand by, or the id itself.
static func hand_key(engine, id: String) -> String:
	var found = engine._hands_by_id.get(id)
	return StoryletBundle.effective_game_id(found["hand"]) if found != null else id


## The gameId a save names a box by, or the id itself.
static func box_key(engine, id: String) -> String:
	var box = engine._boxes_by_id.get(id)
	return StoryletBundle.effective_game_id(box) if box != null else id


## Plan a whole-envelope load: {"report", "spent": [internal card id], "flows": {flow id: cleaned blob}, and
## "sections" (the cleaned property values to move into the registry) when the envelope carries values}.
## Nothing here touches the engine.
static func plan_load(engine, envelope: Dictionary) -> Dictionary:
	var draft := LoadReport.empty_draft()
	var shared_half: Dictionary = envelope.get("shared", {})
	var saved_flows: Dictionary = envelope.get("flows", {})
	var moved = _carried_values(envelope)
	var shared_clean = null
	if moved != null:
		shared_clean = LoadReport.walk_partition(engine, engine._shared_decls, moved["shared"], null, draft)
	var spent: Array = []
	for key in shared_half.get("spent", []):
		var spent_entry = saved_card(engine, str(key))
		if spent_entry != null:
			spent.append(str(spent_entry["card"]["id"]))
		else:
			(draft["droppedSpent"] as Array).append(str(key))
	var sections = null
	if moved != null:
		sections = (moved["rest"] as Dictionary).duplicate()
		Keys.sections_of(shared_clean, null, sections)
	var flows_clean := {}
	var ids: Array = []
	# The flows reopen in the order JS reads the envelope's object in, whatever order this Dictionary was built
	# or parsed in.
	for id in Keys.js_key_order(saved_flows.keys()):
		var fid := str(id)
		ids.append(fid)
		var with_props: Dictionary = (saved_flows[id] as Dictionary).duplicate()
		if moved != null:
			with_props["props"] = (moved["flows"] as Dictionary).get(fid, Keys.empty_partition())
		var clean := plan_flow_restore(engine, fid, with_props, null, draft)
		if sections != null and clean.has("props"):
			# The flow's values go into the registry, where its bags claim them; the restored flow itself
			# carries none.
			Keys.sections_of(clean["props"], fid, sections)
			clean.erase("props")
		flows_clean[fid] = clean
	var out := {
		"report": LoadReport.finish_report(engine._bundle["content"], envelope.get("content", {}), ids, draft),
		"spent": spent, "flows": flows_clean,
	}
	if sections != null:
		out["sections"] = sections
	return out


## The property values an envelope carries, if it has any: a version 1 envelope's per-side values, or a
## standalone engine's registry sections, as {"shared", "flows": {flow id: side}, "rest"}. A game that saves
## its own registry leaves them out: null.
static func _carried_values(envelope: Dictionary) -> Variant:
	var saved_flows: Dictionary = envelope.get("flows", {})
	if envelope.get("schema") == StoryletBundle.SAVE_SCHEMA_V1:
		var v1_flows := {}
		for id in saved_flows:
			v1_flows[str(id)] = (saved_flows[id] as Dictionary).get("props", Keys.empty_partition())
		return {"shared": (envelope.get("shared", {}) as Dictionary).get("props", Keys.empty_partition()), "flows": v1_flows, "rest": {}}
	if envelope.get("registry") is Dictionary:
		var flow_ids := {}
		for id in saved_flows:
			flow_ids[str(id)] = true
		return Keys.partitions_from_sections(envelope["registry"], flow_ids)
	return null


## Plan one flow's restore, filing what doesn't fit in `draft`. Every key the blob carries resolves to this
## build's internal id. `other_claims` is the rest of the world's shared ledger, given only for a SINGLE-flow
## restore into a live engine: a whole-envelope load rebuilds every flow from one moment, so there's nobody
## else to compete with.
static func plan_flow_restore(engine, id: String, saved: Dictionary, other_claims, draft: Dictionary) -> Dictionary:
	var clean := {}
	# A flow blob without properties (the registry has them) has nothing to walk.
	if saved.has("props"):
		clean["props"] = LoadReport.walk_partition(engine, engine._flow_decls, saved["props"], id, draft)
	clean.merge({
		"turns": {},
		"prng": int(saved.get("prng", 0)),
		"cooldowns": _restored_cooldowns(engine, id, saved, draft),
		"board": _restored_board(engine, id, saved, other_claims, draft),
		"playLog": (saved.get("playLog", []) as Array).duplicate(true),
	})
	clean["turns"] = _restored_turns(engine, saved)
	return clean


static func _restored_cooldowns(engine, flow: String, saved: Dictionary, draft: Dictionary) -> Dictionary:
	var cooldowns := {}
	for key in saved.get("cooldowns", {}):
		var cooled = saved_card(engine, str(key))
		if cooled != null:
			cooldowns[str(cooled["card"]["id"])] = saved["cooldowns"][key]
		else:
			(draft["droppedCooldowns"] as Array).append({"flow": flow, "card": str(key)})
	return cooldowns


## The board, hand by hand. A card or hand the build no longer has is evicted, named by the key the save
## carries, since it has no gameId left; everything the build still knows is named by its gameId. A shared
## card whose world copies the other flows already hold is evicted as `claimed-elsewhere`.
static func _restored_board(engine, flow: String, saved: Dictionary, other_claims, draft: Dictionary) -> Dictionary:
	var board := {}
	var restored := {}
	for hand_key in saved.get("board", {}):
		var known = saved_hand(engine, str(hand_key))
		if known == null:
			for key in saved["board"][hand_key]:
				(draft["evicted"] as Array).append({"flow": flow, "hand": str(hand_key),
					"card": _card_report_name(engine, str(key)), "reason": "hand-vanished"})
			continue
		var hand_name := StoryletBundle.effective_game_id(known["hand"])
		var kept: Array = []
		for key in saved["board"][hand_key]:
			var entry = saved_card(engine, str(key))
			if entry == null:
				(draft["evicted"] as Array).append({"flow": flow, "hand": hand_name,
					"card": str(key), "reason": "vanished"})
				continue
			var card_id := str(entry["card"]["id"])
			if other_claims != null and Dealing.card_is_shared(entry["card"], bool(entry["deck"].get("shared", false))):
				var elsewhere := float((other_claims as Dictionary).get(str(card_id), 0))
				var here := float(restored.get(str(card_id), 0))
				if elsewhere + here >= Dealing.shared_cap(entry["card"]):
					(draft["evicted"] as Array).append({"flow": flow, "hand": hand_name,
						"card": StoryletBundle.effective_game_id(entry["card"]), "reason": "claimed-elsewhere"})
					continue
				restored[card_id] = here + 1.0
			kept.append(card_id)
		board[str(known["hand"]["id"])] = kept
	return board


static func _restored_turns(engine, saved: Dictionary) -> Dictionary:
	var turns := {}
	for key in saved.get("turns", {}):
		var box = saved_box(engine, str(key))
		if box != null:
			turns[str(box["id"])] = saved["turns"][key]
	return turns


static func _card_report_name(engine, key: String) -> String:
	var entry = saved_card(engine, key)
	return StoryletBundle.effective_game_id(entry["card"]) if entry != null else key
