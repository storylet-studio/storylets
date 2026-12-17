@tool   # editor-reachable alongside the engine
# Property addresses: the owner segment of `box.village.mood` and the internal id the stores are keyed by,
# both ways round. The stores, the save and the ladders stay keyed by internal id, so a save survives a
# rename; everything a game or a tool reads is addressed by gameId. This is the one place the two meet.
#
# The indexes live on the engine, one per owned scope (_owner_game_ids, _owner_ids, _owner_repeated,
# _owner_zone_qualified), each built in bundle order, and a repeated key doesn't overwrite the first.
#
# Box, deck, hand and card gameIds are unique bundle-wide, so for three of the four scopes the segment is
# simply the gameId. A TAG's gameId is unique only within its group, and a group's only within its box, so two
# boxes may each name a tag "docks". Wherever a tag gameId repeats, the value scope's segment is box-qualified
# ("value.<boxGameId>/<tagGameId>.<name>"), and the short form is REFUSED rather than resolved to the first in
# bundle order. A ZONE of the project map is the one tag with no qualified form: it belongs to no box, so it's
# written "value.<zone>.<name>" whichever boxes use it, and a box-qualified form of it is refused, naming the
# short form. No class_name: the engine and its flows preload it.
extends RefCounted


## File one entity under its scope, both ways round. A repeated gameId leaves the first in place.
static func index_owner(engine, kind: String, entity: Dictionary) -> void:
	var game_id := StoryletBundle.effective_game_id(entity)
	var id := str(entity["id"])
	(engine._owner_game_ids[kind] as Dictionary)[id] = game_id
	var by_game_id: Dictionary = engine._owner_ids[kind]
	if not by_game_id.has(game_id):
		by_game_id[game_id] = id


## The value scope's index, whole: the segment each tag PRINTS, every segment an address ACCEPTS, the gameIds
## that need qualifying, and the box-qualified forms of the project map's zones, which are refused.
##
## Built from the whole bundle rather than tag by tag, because whether a tag's own gameId is enough is a
## question about the OTHER boxes. The qualified form is always accepted; the short form is accepted while one
## tag in the bundle carries the gameId and refused when more do.
static func index_value_owners(engine, bundle: Dictionary) -> void:
	var ids: Array[String] = []
	var game_ids: Array[String] = []
	var qualified: Array[String] = []
	for box in bundle["boxes"]:
		var box_game_id := StoryletBundle.effective_game_id(box)
		for group in box["tagGroups"]:
			for tag in group["tags"]:
				var game_id := StoryletBundle.effective_game_id(tag)
				ids.append(str(tag["id"]))
				game_ids.append(game_id)
				qualified.append("%s/%s" % [box_game_id, game_id])
	# Distinct qualified forms per gameId. Distinct rather than a count: two groups in ONE box may also name a
	# tag the same way, and a refusal that offered the same address twice would be no help at all. The compiler
	# warns that a tag gameId must be unique within its box, across all of that box's groups; until it refuses
	# one, the first in bundle order answers.
	var forms: Dictionary = {}
	for i in ids.size():
		var list: Array = forms.get(game_ids[i], [])
		if not list.has(qualified[i]):
			list.append(qualified[i])
		forms[game_ids[i]] = list
	var by_id: Dictionary = engine._owner_game_ids["value"]
	var by_segment: Dictionary = engine._owner_ids["value"]
	var repeated: Dictionary = engine._owner_repeated["value"]
	for i in ids.size():
		var candidates: Array = forms[game_ids[i]]
		var ambiguous := candidates.size() > 1
		by_id[ids[i]] = qualified[i] if ambiguous else game_ids[i]
		if not by_segment.has(qualified[i]):
			by_segment[qualified[i]] = ids[i]
		if not ambiguous and not by_segment.has(game_ids[i]):
			by_segment[game_ids[i]] = ids[i]
		if ambiguous:
			repeated[game_ids[i]] = candidates
	# The zones, after the box tags and never in `repeated`. A zone whose gameId a box tag also uses is a bundle
	# refused at construction, so the "first in wins" below decides nothing in a bundle that loads; it keeps the
	# box tag's short form rather than letting the zone take it over silently.
	var map = bundle.get("map")
	if map is Dictionary:
		var zone_qualified: Dictionary = engine._owner_zone_qualified["value"]
		for tag in map["group"]["tags"]:
			var game_id := StoryletBundle.effective_game_id(tag)
			by_id[str(tag["id"])] = game_id
			if not by_segment.has(game_id):
				by_segment[game_id] = str(tag["id"])
			for box in bundle["boxes"]:
				zone_qualified["%s/%s" % [StoryletBundle.effective_game_id(box), game_id]] = game_id


## One owned property owner's ADDRESS, segment and all: "box.village" for the box whose internal id is
## "b_village". A formatter, never a lookup key. An owner the build no longer has (a save that outlived an edit)
## keeps the id it arrived with: there's no gameId left to give it, which is the rule a load report's
## evictions use too.
static func address_of(engine, kind: String, id: String) -> String:
	var game_id = (engine._owner_game_ids[kind] as Dictionary).get(id)
	return "%s.%s" % [kind, game_id if game_id != null else id]


## What an address's owner segment resolves to: {"id", "legacy"}, or {} when the segment names no owner at
## all, or {"ambiguous": [candidates]} for a short-form value segment more than one box answers to, or
## {"zone": zone} for a box-qualified value segment naming a project-map zone. "legacy" says the caller used
## the old form (an internal id where a gameId belongs), which still resolves and earns a diagnostic; a later
## release refuses it.
static func resolve_owner(engine, kind: String, segment: String) -> Dictionary:
	# Checked before the lookup, because an ambiguous short form is deliberately left out of the segment map.
	var candidates = (engine._owner_repeated[kind] as Dictionary).get(segment)
	if candidates != null:
		return {"ambiguous": candidates}
	# A zone belongs to no box, so a box-qualified form of one is never accepted.
	var zone = (engine._owner_zone_qualified[kind] as Dictionary).get(segment)
	if zone != null:
		return {"zone": str(zone)}
	var by_game_id = (engine._owner_ids[kind] as Dictionary).get(segment)
	if by_game_id != null:
		return {"id": str(by_game_id), "legacy": false}
	# A gameId that equals its id took the branch above, so anything reaching here and known as an id is the
	# old spelling.
	if (engine._owner_game_ids[kind] as Dictionary).has(segment):
		return {"id": segment, "legacy": true}
	return {}


## Resolve an owner segment, or the refusal every property address shares, so the engine's surface and a
## flow's answer alike: {"id", "legacy"} or {"error": message}.
static func owner_or_error(engine, kind: String, segment: String, name: String) -> Dictionary:
	var owner := resolve_owner(engine, kind, segment)
	if owner.has("ambiguous"):
		return {"error": ambiguous_address_message(segment, name, owner["ambiguous"])}
	if owner.has("zone"):
		return {"error": zone_qualified_address_message(segment, owner["zone"], name)}
	if owner.is_empty():
		return {"error": 'no %s store "%s"' % [kind, segment]}
	return owner


## What an ambiguous short-form value address is told: the candidates, in full, because "that names two
## tags" without them leaves a host reading a bundle it didn't write to find out which boxes.
static func ambiguous_address_message(segment: String, name: String, candidates: Array) -> String:
	var forms: Array[String] = []
	for q in candidates:
		forms.append('"value.%s.%s"' % [str(q), name])
	var list := ""
	if forms.size() == 1:
		list = forms[0]
	elif forms.size() > 1:
		list = ", ".join(forms.slice(0, forms.size() - 1)) + " or " + forms[forms.size() - 1]
	return '"value.%s.%s" names a tag in %d boxes; write %s' % [segment, name, candidates.size(), list]


## What a box-qualified address naming a project-map zone is told: why the form is wrong, and the address
## that works.
static func zone_qualified_address_message(segment: String, zone: String, name: String) -> String:
	return '"value.%s.%s": "%s" is a zone of the project map, which belongs to no box; write "value.%s.%s"' \
		% [segment, name, zone, zone, name]


## What a legacy address is told. It NAMES the address to move to, so a host never has to search a bundle for
## ids it never chose.
static func legacy_address_message(engine, kind: String, segment: String, name: String) -> String:
	return '"%s.%s.%s" names the %s by its internal id; write "%s.%s". The internal-id form is refused after the next release.' \
		% [kind, segment, name, kind, address_of(engine, kind, segment), name]
