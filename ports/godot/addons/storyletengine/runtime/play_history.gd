@tool   # editor-reachable alongside the engine
# A flow's play history as conditions read it: how often a card has been played and how long ago, and the same
# for every card with a tag. The play log is the record and what a save keeps; this is a summary of it, kept in
# step as plays are added and rebuilt when the log is replaced, so it can't drift from the log. A history
# condition asks once per candidate card per ask, so these answer straight from a Dictionary rather than by
# walking a log that grows the longer someone plays. No class_name: each flow preloads it and keeps one.
#
# The host it builds holds bound METHODS, never lambdas: a GDScript lambda that touches a member holds a strong
# reference to its object, and a host cached on a flow would make the flow its own cycle, never freed. A bound
# method carries the object's id and nothing more.
extends RefCounted

## A shared empty stand-in for an absent "tags" bag. Read-only by construction.
const _NO_TAGS := {}

## Card gameId -> {"card", "deck", "box"}: the engine's own index, read, never written.
var _cards_by_game_id: Dictionary
var _play_count: Dictionary = {}
var _last_play_of: Dictionary = {}
var _tag_play_count: Dictionary = {}
var _last_play_in_tag: Dictionary = {}


func _init(cards_by_game_id: Dictionary) -> void:
	_cards_by_game_id = cards_by_game_id


## The key for one (box, group, tag). The BOX is in it because history is the asking box's own: a project-map
## zone is one tag every box on the map uses, and without the box a play at the quay in one box would count as
## an encounter at the quay in another. A UNIT SEPARATOR (U+001F) joins the three: ids are letters, digits and
## underscores and can't contain one, so two triples can never meet in one key. Not NUL, which GDScript won't
## carry in a string. Every runtime spells it the same way.
static func tag_key(box_id: String, group_id: String, tag_id: String) -> String:
	return "%s\u001f%s\u001f%s" % [box_id, group_id, tag_id]


## Add one play. Keyed by the PLAYED card's own box, groups and tags, so a card in another box never matches a
## group name asked in this one.
func add(record: Dictionary) -> void:
	var card: String = record["card"]
	_play_count[card] = int(_play_count.get(card, 0)) + 1
	_last_play_of[card] = record
	var entry = _cards_by_game_id.get(card)
	if entry == null:
		return
	var tags: Dictionary = entry["card"]["tags"] if entry["card"].has("tags") else _NO_TAGS
	for group_id in tags:
		for tag_id in tags[group_id]:
			var key := tag_key(entry["box"]["id"], group_id, tag_id)
			_tag_play_count[key] = int(_tag_play_count.get(key, 0)) + 1
			_last_play_in_tag[key] = record


## Start again from a whole log: when the flow's log is replaced, not added to.
func rebuild(log: Array) -> void:
	_play_count.clear()
	_last_play_of.clear()
	_tag_play_count.clear()
	_last_play_in_tag.clear()
	for record in log:
		add(record)


## The history functions for conditions in one box, as the evaluator's host. A group name resolves in that
## box, and the counts are that box's own plays. Turns since a play are measured on the played card's box's
## clock.
##
## `key_of(box, group, tag)` is a (group, tag) name pair's key in a box, or null when either is unknown there,
## which answers "never". `turn_of(box_id)` and `next_random()` are read at each call, so the host answers with
## the flow's state as it is then (a restore replaces the flow's clocks and a peek swaps its generator), which
## is what lets a flow build it once per box. bind() appends, so the box comes after a function's own
## arguments.
func host_for(box: Dictionary, key_of: Callable, turn_of: Callable, next_random: Callable) -> Dictionary:
	return {
		"next_random": next_random,
		"count_played": _count_played,
		"turns_since_played": _turns_since_played.bind(turn_of),
		"count_played_in": _count_played_in.bind(box, key_of),
		"turns_since_played_in": _turns_since_played_in.bind(box, key_of, turn_of),
	}


func _count_played(card: String) -> float:
	return float(_play_count.get(card, 0))


func _turns_since_played(card: String, turn_of: Callable) -> float:
	var last = _last_play_of.get(card)
	return _since(last, turn_of) if last != null else StoryletDialect.NEVER_PLAYED


func _count_played_in(group: String, tag: String, box: Dictionary, key_of: Callable) -> float:
	var key = key_of.call(box, group, tag)
	return 0.0 if key == null else float(_tag_play_count.get(key, 0))


func _turns_since_played_in(group: String, tag: String, box: Dictionary, key_of: Callable, turn_of: Callable) -> float:
	var key = key_of.call(box, group, tag)
	var last = null if key == null else _last_play_in_tag.get(key)
	return _since(last, turn_of) if last != null else StoryletDialect.NEVER_PLAYED


func _since(record: Dictionary, turn_of: Callable) -> float:
	var entry = _cards_by_game_id.get(record["card"])
	if entry == null:
		return StoryletDialect.NEVER_PLAYED
	return float(turn_of.call(entry["box"]["id"])) - float(record["turn"])
