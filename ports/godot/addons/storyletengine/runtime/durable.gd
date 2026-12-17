@tool   # editor-reachable alongside the engine
# Durable halves: what outlives a run. The engine's half is the installation's memory (the shared `durable`
# properties and shared one-shots spent), and a flow's half is the player's pocket (its own). Which
# declarations and cards belong to which half is decided by both flags at once: `durable` says whether,
# `shared` says which half. A save keys by internal id so it survives a rename; a durable half keys by name
# (the property address, the card's gameId) so a person can read it and it crosses builds, and a rename shows
# up in the report instead. No class_name: the engine and its flows preload it.
#
# A durable prop is {"address", "kind", "owner" (absent for story), "decl"}: one durable declaration on one
# side, with the address a durable half keys it by, and where its bag is.
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")
const Inputs := preload("res://addons/storyletengine/runtime/inputs.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")


## A boolean flag that is present and true, as JS's `=== true` asks.
static func flag_set(d: Dictionary, key: String) -> bool:
	var v = d.get(key)
	return v is bool and v


## Every durable declaration in one side's declaration set, in bundle order. Where two owners print the same
## address (two groups in one box naming a tag alike) the first answers, which is the rule an address lookup
## keeps too.
static func durable_props(engine, decls: Dictionary) -> Array:
	var out: Array = []
	var seen := {}
	for decl in decls["story"]:
		if flag_set(decl, "durable"):
			var address := "story." + str(decl["name"])
			if not seen.has(address):
				seen[address] = true
				out.append({"address": address, "kind": "story", "decl": decl})
	for kind in Properties.OWNED_KINDS:
		for owner_id in decls[kind]:
			for decl in decls[kind][owner_id]:
				if not flag_set(decl, "durable"):
					continue
				var address := "%s.%s" % [Addresses.address_of(engine, kind, owner_id), str(decl["name"])]
				if seen.has(address):
					continue
				seen[address] = true
				out.append({"address": address, "kind": kind, "owner": owner_id, "decl": decl})
	return out


## Where one durable prop's bag is on a side (the engine's shared bags, or a flow's own); null when that owner
## has no bag there.
static func durable_bag(p: Dictionary, prop: Dictionary) -> StoryletPropertyBag:
	if prop["kind"] == "story":
		return p["story"]
	return (p[prop["kind"]] as Dictionary).get(prop["owner"])


## One half's values, keys in byte order so the same state writes the same text. An address never looks like
## an integer (it has a dot in it), so a JS object keeps that order too. Deep-copied.
static func durable_values(p: Dictionary, props: Array) -> Dictionary:
	var found := {}
	for prop in props:
		var bag := durable_bag(p, prop)
		if bag == null:
			continue
		var name := str(prop["decl"]["name"])
		if bag.values.has(name):
			var value = bag.values[name]
			found[prop["address"]] = (value as Array).duplicate() if value is Array else value
	var keys: Array = found.keys()
	keys.sort()
	var out := {}
	for address in keys:
		out[address] = found[address]
	return out


## "" when a durable half may be loaded here, else the refusal: a shape this runtime doesn't know, or another
## project's state. The two refusals every durable load makes before anything moves.
static func durable_refusal(engine, save) -> String:
	var schema = save.get("schema") if save is Dictionary else null
	if not (schema is String and schema == StoryletBundle.DURABLE_SCHEMA):
		var said: String = Inputs.js_text(schema) if save is Dictionary and (save as Dictionary).has("schema") else "undefined"
		return "unsupported durable schema: %s" % said
	var content = save.get("content")
	var saved_project = content.get("project") if content is Dictionary else null
	var project := str(engine._bundle["content"]["project"])
	if not (saved_project is String and saved_project == project):
		var said: String = Inputs.js_text(saved_project) if content is Dictionary and (content as Dictionary).has("project") else "undefined"
		return 'durable state is for project "%s", bundle is "%s"' % [said, project]
	return ""


## A value a property can hold, as a durable half carries it: anything but an array of something other than
## strings. A null and a Dictionary fit no declaration anyway; an array of numbers would fit an unconstrained
## flags declaration and put numbers in a flags bag, so it's held to fit nothing, as the Unreal and Unity ports
## hold it.
static func _durable_readable(value) -> bool:
	if not (value is Array):
		return true
	for item in (value as Array):
		if not (item is String):
			return false
	return true


## Walk one durable half against this build's durable declarations and durable cards on one side (`flow` names
## the flow for a pocket; null, it's the engine's memory), filing what doesn't fit in the load report. Pure:
## the caller writes the plan, {"values": {address: {"prop", "value"}}, "cards": [internal card id]}.
##
## A value lands only at an address this build declares DURABLE ON THIS SIDE: a renamed property, one no longer
## durable, and one that moved to the other side of `shared` are all dropped, since this half would never have
## carried them. A value its declaration no longer takes is retyped and takes the default, and a durable
## declaration the half doesn't carry is defaulted. A spend lands only on a card that's still a durable
## one-shot on this side. Otherwise it's a dropped cooldown (a pocket's spends are cooldowns) or a dropped spent
## card (a memory's are the engine's spent set), named by the gameId the half carried.
static func plan_durable(engine, props: Array, cards: Array, save: Dictionary, flow, draft: Dictionary) -> Dictionary:
	var at := func(path: String) -> Dictionary:
		var entry := {"path": path}
		if flow != null:
			entry["flow"] = flow
		return entry
	var by_address := {}
	for prop in props:
		by_address[prop["address"]] = prop
	var carried = save.get("values")
	if not (carried is Dictionary):
		carried = {}
	var values := {}
	for address in carried:
		var prop = by_address.get(str(address))
		if prop == null:
			(draft["droppedProperties"] as Array).append(at.call(str(address)))
			continue
		if not (_durable_readable(carried[address]) and StoryletPropertyBag.value_fits(prop["decl"], carried[address])):
			(draft["retypedProperties"] as Array).append(at.call(str(address)))
			continue
		values[str(address)] = {"prop": prop, "value": carried[address]}
	for prop in props:
		if not (carried as Dictionary).has(prop["address"]):
			(draft["defaultedProperties"] as Array).append(at.call(str(prop["address"])))
	var eligible := {}
	for entry in cards:
		eligible[entry["card"]["id"]] = true
	var spend: Array = []
	var spent = save.get("spent")
	for game_id in (spent if spent is Array else []):
		var entry = engine._cards_by_game_id.get(str(game_id))
		if entry != null and eligible.has(entry["card"]["id"]):
			spend.append(str(entry["card"]["id"]))
		elif flow != null:
			(draft["droppedCooldowns"] as Array).append({"flow": flow, "card": str(game_id)})
		else:
			(draft["droppedSpent"] as Array).append(str(game_id))
	return {"values": values, "cards": spend}


## Write one durable value as the host: silently, as every host write is, and past a `writable: false`, which
## is the story's promise and not the game's.
static func put_durable(bag: StoryletPropertyBag, name: String, value) -> void:
	if bag != null:
		bag.set_value(name, StoryletValues.to_value(value), {"silent": true, "reason": "host durable", "host": true})
