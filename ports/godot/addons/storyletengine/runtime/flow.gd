@tool   # editor-reachable alongside the engine
# StoryletFlow: one personal playthrough of a StoryletEngine's world. The engine owns the bundle, the lookups,
# the SHARED half of every property and the host scopes (@world, ...); a flow owns its own PRNG, per-box clocks,
# cooldowns, board, play history and per-flow properties. Every property is either shared or per flow, by its
# declaration, so a read is a union of two bags and a write goes to whichever bag declares the name. The JS
# runtime's Flow, held to the same conformance corpus.
#
# Refusals (GDScript has no exceptions; the convention at the head of engine.gd): the setters (play(),
# discard(), advance_turns(), set_property()) RETURN an error String, "" on success; every other verb returns
# its empty shape. Every refusal is kept for last_error(), cleared by the next call that succeeds. A
# programmer's mistake also push_errors; a refusal that's part of play (a gated-shut outcome) is returned and
# kept, not pushed. A CLOSED flow's handle is inert: every verb refuses (peek carries "error" too).
#
# Lifetime: a flow holds its engine WEAKLY. The engine owns its flows (it keeps every one alive for get_flow
# and the shared ledger), so a strong reference back would make the pair a cycle that reference counting never
# frees, and a dropped engine would stay in memory for the life of the process. Keep the StoryletEngine for as
# long as you play its flows. When it's freed, every flow it held closes, and a handle you kept refuses as any
# closed one does, saying why.
class_name StoryletFlow
extends RefCounted

const PLAY_OPTION_KEYS := ["advance_turns"]

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")
const Dealing := preload("res://addons/storyletengine/runtime/dealing.gd")
const Durable := preload("res://addons/storyletengine/runtime/durable.gd")
const Keys := preload("res://addons/storyletengine/runtime/keys.gd")
const PlayHistory := preload("res://addons/storyletengine/runtime/play_history.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")
const SaveState := preload("res://addons/storyletengine/runtime/save_state.gd")
const Scopes := preload("res://addons/storyletengine/runtime/scopes.gd")
const Writes := preload("res://addons/storyletengine/runtime/writes.gd")

var _engine_ref: WeakRef
var _engine: StoryletEngine:
	get:
		return _engine_ref.get_ref()
## This flow's name, as open_flow was given it. Read-only: the engine files the
## flow under this name, so a handle renamed after the fact would save, log and
## close under one name while the engine knew it by another.
var id: String:
	get:
		return _id
	set(_value):
		push_error('StoryletFlow: id is read-only (flow "%s")' % _id)
var _id: String
var _closed := false
## Why the last refusing verb was refused, or "" when it wasn't: see last_error().
var _last_error := ""
## Set when the engine was freed rather than the flow closed: the refusal then
## names the cause, since nothing the host did to the flow explains it.
var _engine_gone := false
## Copied off the engine at construction, so the hottest reads (every condition,
## every candidate card, every event) cost no trip through the weak reference.
## Each is fixed for the engine's life.
var _dialect: Dictionary
var _required_groups: Dictionary
var _log_cap: int

var _prng: StoryletMulberry32
# Per-box turn counters, keyed by box id, PER FLOW.
var _turn_counts: Dictionary = {}
# Absolute next-eligible turn per card id; float(MAX_SAFE_INTEGER) = never.
var _cooldowns: Dictionary = {}
# The board: hand contents (card ids, dealt order), keyed by hand id.
var _board_contents: Dictionary = {}
# Play records: {"card": gameId, "outcome": gameId, "turn": float}.
var _play_log: Array = []
## This flow's play history as conditions read it, kept in step with _play_log (play_history.gd). Not saved:
## the log is the record, and this is worked out from it.
var _history: PlayHistory

# The per-flow partitions: {"story": bag, "box"/"deck"/"hand"/"value": {id: bag}},
# each bag that declares something registered under this flow's keys.
var _stores: Dictionary = {}
# The registry keys this flow's bags are registered under, until released.
var _registered: Array[String] = []
## This flow's bags that declare something, as [registry key, bag] pairs: what
## mount_bags registers.
var _bag_keys: Array = []

var _trace_handlers: Array[Callable] = []
var _log_entries: Array = []
var _log_seq: int = 0


## @internal - built by StoryletEngine.open_flow / load_game only.
func _init(engine: StoryletEngine, flow_id: String, seed_value: int) -> void:
	_engine_ref = weakref(engine)
	_id = flow_id
	_dialect = engine._dialect
	_required_groups = engine._required_groups
	_log_cap = engine._log_cap
	_prng = StoryletMulberry32.new(seed_value)
	_history = PlayHistory.new(engine._cards_by_game_id)
	# Keyed by internal id and ADDRESSED by gameId.
	var stores := Properties.build_partition(engine, engine._flow_decls)
	_stores = stores
	# Register the bags: each claims whatever the registry holds for its key (a load); open_flow discarded that
	# first for a fresh flow.
	_put(Keys.flow_key(flow_id, "story"), stores["story"])
	for kind in Properties.OWNED_KINDS:
		for owner_id in stores[kind]:
			_put(Keys.flow_key(flow_id, kind, owner_id), stores[kind][owner_id])
	# A bag that claimed values a refitting load parked says what it put back.
	engine.report_refits()
	for box in engine._bundle["boxes"]:
		_turn_counts[box["id"]] = 0.0
		for hand in box["hands"]:
			_board_contents[hand["id"]] = []


func is_closed() -> bool:
	return _closed


## Close this flow: the handle goes inert, every verb refuses.
func close() -> void:
	if _closed:
		return
	_engine.drop_flow(id, self)
	mark_closed()


## Why the last refusing verb on this flow was refused (also push_error'd), or
## "" when it succeeded: turn, peek, deal, deal_many, board, outcomes, play,
## discard, advance_turns, list_boxes, list_bags, list_properties,
## get_property, set_property, save_durable. Set on a refusal and cleared by
## the next of those calls that succeeds; a setter (play, discard,
## advance_turns, set_property) also returns it (the convention at the head of
## engine.gd).
func last_error() -> String:
	return _last_error


## Refuse the verb under way: push_error the message and keep it for
## last_error(). Returns the message, for a setter.
func _refuse(verb: String, message: String) -> String:
	_last_error = message
	push_error("StoryletFlow.%s: %s" % [verb, message])
	return message


func _put(key: String, bag: StoryletPropertyBag) -> void:
	if bag.declarations().is_empty():
		return   # holds nothing: not registered
	_bag_keys.append([key, bag])
	if _engine._registry.mount_owned(key, bag, {"owner": Keys.OWNER}) == "":
		_registered.append(key)


## @internal - register this flow's bags again, when a failed hot_swap hands them back. Each claims what the
## registry holds for it.
func mount_bags() -> void:
	for pair in _bag_keys:
		if _engine._registry.mount_owned(pair[0], pair[1], {"owner": Keys.OWNER}) == "":
			_registered.append(pair[0])


## @internal - the registry keys this flow holds right now.
func registered_keys() -> Array:
	return _registered.duplicate()


## @internal
func mark_closed() -> void:
	release_bags(false)
	_close_down()


## @internal - the engine is being freed: this flow closes where it stands. Its
## bags are left registered, as they would be had the engine lived on; the
## engine is past the point of asking anything of.
func engine_freed() -> void:
	_engine_gone = true
	_close_down()


func _close_down() -> void:
	_closed = true
	# The caches hold nothing that keeps an object alive (bound methods carry an
	# object id, not a reference), but a closed flow never asks again.
	_hosts_by_box.clear()
	_scope_bases.clear()
	_scope_view = null
	# A closed flow never emits again, so its handlers go: one that holds this flow
	# (a game's handler reading the board) would otherwise keep it alive for good.
	_trace_handlers.clear()


## What a verb refused on a closed flow says.
func _closed_message() -> String:
	if _engine_gone:
		return 'flow "%s" is closed: its engine was freed (keep the StoryletEngine for as long as you play its flows)' % _id
	return 'flow "%s" is closed' % _id


## @internal - take this flow's bags out of the registry; with `keep`, their
## values wait there for the flow that replaces this one (a load into the
## game's registry). Idempotent.
func release_bags(keep: bool) -> void:
	for key in _registered:
		_engine._registry.remove(key, {"keep": keep})
	_registered.clear()


# A store's merged read for one owner: the flow's own bag first, the shared
# bag behind it. Names are disjoint (shared XOR per-flow by declaration), so
# "first" is routing, not shadowing.
func _read_pair(kind: String, owner_id: String, name: String) -> Variant:
	var own = _stores[kind].get(owner_id)
	if own != null:
		var v = (own as StoryletPropertyBag).get_value(name)
		if v != null:
			return v
	var shared = _engine._shared[kind].get(owner_id)
	if shared != null:
		return (shared as StoryletPropertyBag).get_value(name)
	return null


func _read_story(name: String) -> Variant:
	var v = (_stores["story"] as StoryletPropertyBag).get_value(name)
	if v != null:
		return v
	return (_engine._shared["story"] as StoryletPropertyBag).get_value(name)


# A store's full value view for one owner: shared under the flow's own.
func _values_of(kind: String, owner_id: String) -> Dictionary:
	var out := {}
	var shared = _engine._shared[kind].get(owner_id)
	if shared != null:
		for n in (shared as StoryletPropertyBag).values:
			out[n] = (shared as StoryletPropertyBag).values[n]
	var own = _stores[kind].get(owner_id)
	if own != null:
		for n in (own as StoryletPropertyBag).values:
			out[n] = (own as StoryletPropertyBag).values[n]
	return out


## A box's current turn, on THIS flow's clock. NAN (with
## push_error) on an unknown box or a closed flow.
func turn(box_ref: String) -> float:
	_last_error = ""
	if _closed:
		_refuse("turn", _closed_message())
		return NAN
	var box = _resolve_box(box_ref)
	if box == null:
		_refuse("turn", 'unknown box "%s"' % box_ref)
		return NAN
	return _turn_counts.get(box["id"], 0.0)


## Subscribe to this flow's deal and play trace. Returns the unsubscribe Callable.
##
## The same Callable subscribed twice is registered once, so one unsubscribe removes it.
func subscribe_trace(handler: Callable) -> Callable:
	if not _trace_handlers.has(handler):
		_trace_handlers.append(handler)
	# A method Callable, not a lambda (see StoryletEngine.subscribe_trace).
	return _erase_from.bind(_trace_handlers, handler)


static func _erase_from(listeners: Array, fn: Callable) -> void:
	listeners.erase(fn)


func _tracing() -> bool:
	return not _trace_handlers.is_empty() or _log_cap >= 0 or _engine.engine_tracing()


func _emit(event: Dictionary, turn_stamp = null) -> void:
	if _log_cap >= 0:
		var entry := event.duplicate()
		entry["seq"] = _log_seq
		_log_seq += 1
		if turn_stamp != null:
			entry["turn"] = turn_stamp
		_log_entries = StoryletEngine._append_capped(_log_entries, entry, _log_cap)
	# Over a COPY, and skipping anything freed: see the note on
	# StoryletEngine.emit_engine, which this mirrors.
	for handler in _trace_handlers.duplicate():
		if handler.is_valid():
			handler.call(event)
	_engine.emit_engine(_id, event, turn_stamp)


## The retained flow log (opt-in via the engine's log option), oldest first,
## capped. NOT saved; the durable play history in a save stays the play log.
func log() -> Array:
	_log_entries = StoryletEngine._capped(_log_entries, _log_cap)
	return _log_entries


## Empty the retained log; seq keeps counting.
func clear_log() -> void:
	_log_entries = []


# --- expression plumbing ------------------------------------------------------

# Tag group names belong to their box: two boxes may name a group the same way, so a name is only ever
# resolved inside the box being asked, never bundle-wide. The lookup and its memo live
# on the engine (StoryletEngine.group_in_box), since the answer depends on the
# bundle alone.
func _group_in_box(box: Dictionary, reference: String) -> Variant:
	return _engine.group_in_box(box, reference)


## One host per box, built once, so a box nobody asks in costs nothing. Its functions read the play history,
## the clocks and the generator LIVE, so a cached host answers with current state.
var _hosts_by_box: Dictionary = {}


func _host(box: Dictionary) -> Dictionary:
	var box_id: String = box["id"]
	if _hosts_by_box.has(box_id):
		return _hosts_by_box[box_id]
	var made := _history.host_for(box, _engine.tag_key_in, _turn_of, _host_next_random)
	_hosts_by_box[box_id] = made
	return made


# Through the method rather than bound to the generator: a restore replaces _prng, and a peek swaps it, and a
# host cached before either must draw from the one in use.
func _host_next_random() -> float:
	return _prng.next()


## A box's clock on this flow, for the play history: turns since a play are measured on the played card's
## box's clock.
func _turn_of(box_id: String) -> float:
	return float(_turn_counts.get(box_id, 0.0))


# The ladder behind one composed @hand name, or null when the name is not a
# quality (or came from criteria, which are tag names, never state).
func _hand_ladder(hand_env: Dictionary, name: String) -> Variant:
	var source = hand_env["sources"].get(name)
	if source == null:
		return null
	match str(source.get("kind", "")):
		"value":
			return (_engine._value_ladders.get(source["id"], {}) as Dictionary).get(name)
		"hand":
			return (_engine._hand_ladders.get(source["id"], {}) as Dictionary).get(name)
	return null


## Every scope an ask in one box (and deck) sees except @hand, which is the
## ask's own: built once per registry generation and kept, keyed by box id or
## "<box id>\u001f<deck id>". JS builds its readers once per flow; these are the
## same readers with the registry's other scopes under them, so a registry that
## gains or loses a scope (its view is a new Dictionary then) starts them afresh.
var _scope_bases: Dictionary = {}
## The registry view the bases were built over.
var _scope_view = null


# The evaluation environment: @box and @deck are the card under evaluation's; in a hand condition @deck is an
# empty bag, so any reference to it is an evaluation error. Every scope is the flow's MERGED view (its own
# copies over the shared values, names disjoint), and each host scope reads through the engine's resolver.
# Every OTHER scope in the registry (another engine's `patter`, a game's own) reaches the context too, under
# the engine's own tokens. Quality ladders belong to the declarations, so they live on the engine whichever
# side a property is on, with the registry's behind them.
func _eval_ctx(box: Dictionary, deck, hand_env: Dictionary) -> Dictionary:
	var box_id: String = box["id"]
	var deck_id = deck["id"] if deck != null else null
	var others: Dictionary = _engine.registry_view()
	if not is_same(others, _scope_view):
		_scope_bases = {}
		_scope_view = others
	var key: String = box_id if deck_id == null else "%s\u001f%s" % [box_id, deck_id]
	var base = _scope_bases.get(key)
	if base == null:
		# Every other engine's game-wide scope first (every engine reads every
		# scope); this engine's own tokens are its merged views, over the top.
		base = (others["scopes"] as Dictionary).duplicate()
		for token in _engine._host_scopes:
			base[token] = _engine.host_read.bind(token)
		base["story"] = _read_story
		base["box"] = _read_owned.bind("box", box_id)
		base["deck"] = _read_owned.bind("deck", deck_id) if deck_id != null else {}
		_scope_bases[key] = base
	# One copy per context, because @hand is the ask's own: a context shared
	# between asks and rewritten for each would change under an ask that a trace
	# handler interrupts with another.
	var scopes: Dictionary = (base as Dictionary).duplicate()
	scopes["hand"] = hand_env["bag"]
	var ctx := {"scopes": scopes, "host": _host(box)}
	var other_qualities = others["qualities"]
	if _engine._has_qualities or other_qualities != null:
		# The quality channel, answering for THIS ask's box and deck.
		ctx["qualities"] = _ladder_of.bind(box_id, deck_id, hand_env, other_qualities)
	return ctx


# One owned scope's merged read, in the argument order a bound reader is
# called with: the name first, the owner bound after it.
func _read_owned(name: String, kind: String, owner_id: String) -> Variant:
	return _read_pair(kind, owner_id, name)


# The quality channel for one ask, bound per context by _eval_ctx.
func _ladder_of(scope: String, name: String, box_id: String, deck_id, hand_env: Dictionary, other_qualities) -> Variant:
	match scope:
		"story":
			return _engine._story_ladders.get(name)
		"box":
			return (_engine._box_ladders.get(box_id, {}) as Dictionary).get(name)
		"deck":
			# No deck in this ask (a hand condition): the registry's answer, as
			# for any token this engine does not own.
			if deck_id != null:
				return (_engine._deck_ladders.get(deck_id, {}) as Dictionary).get(name)
		"hand":
			return _hand_ladder(hand_env, name)
	# A host scope's ladder (@world, @player, ...), then the registry's answer,
	# as for any token this engine does not own.
	var host_ladder = (_engine._host_ladders.get(scope, {}) as Dictionary).get(name)
	if host_ladder != null:
		return host_ladder
	if other_qualities != null:
		return (other_qualities as Callable).call(scope, name)
	return null


# Evaluate an {src, ast} envelope; a scalar value or an EvalError.
func _eval(expr: Dictionary, ctx: Dictionary) -> Variant:
	# The compiled `ast` IS the node: the evaluator walks the tagged-tuple form
	# a bundle already carries, so there is no deserialise pass and no cache.
	var node = expr.get("ast")
	if not (node is Array):
		return StoryletExpression.error("malformed expression AST")
	return StoryletExpression.evaluate(node, ctx, _dialect)


# A condition gate: absent passes; an evaluation error is never a silent pass. The card or deck is
# unavailable, the game hears of it through on_error,
# tracing or not, and the trace carries it too. `what` ("card", "deck", "hand"
# or "outcome") and `subject` (and, for an outcome, its card as `card`) name
# whose condition it is; the label is built only when an evaluation fails.
func _passes(expr, ctx: Dictionary, what: String, subject, card = null) -> bool:
	if expr == null:
		return true
	var v = _eval(expr, ctx)
	if StoryletExpression.is_error(v):
		_condition_failed(expr, what, subject, card, v.message)
		return false
	return StoryletValues.condition_passes(v)


# Report a condition the engine could not evaluate and counted as false: to the
# game's "on_error" Callable (create's option), or push_warning when none is set,
# so it is never silent; and to the trace as a `diagnostic`. Patterplay's
# _report_error, the same shape. `node` is `card <gameId>`, `deck <gameId>`,
# `hand <gameId>` or `outcome <card gameId>/<outcome gameId>`.
func _condition_failed(expr, what: String, subject, card, message: String) -> void:
	var node: String
	if what == "outcome":
		node = "outcome %s/%s" % [StoryletBundle.effective_game_id(card), StoryletBundle.effective_game_id(subject)]
	else:
		node = "%s %s" % [what, StoryletBundle.effective_game_id(subject) if subject is Dictionary else ""]
	var err := {"flow": _id, "kind": "condition", "node": node}
	var source = expr.get("src") if expr is Dictionary else null
	if source is String and source != "":
		err["source"] = source
	err["message"] = message
	var on_error = _engine._on_error
	if on_error is Callable and (on_error as Callable).is_valid():
		(on_error as Callable).call(err)
	else:
		push_warning("Storylet Engine: the condition on %s in flow '%s' failed, counted as false: %s" % [node, _id, message])
	if _tracing():
		_emit({"type": "diagnostic", "where": node + (" gate" if what == "deck" else " condition"), "message": message})


# --- resolving asks ---------------------------------------------------------------

static func _tag_by_game_id(group: Dictionary, game_id: String) -> Variant:
	for t in group["tags"]:
		if t.get("gameId") == game_id:
			return t
	return null


static func _tag_by_id(group: Dictionary, tag_id) -> Variant:
	for t in group["tags"]:
		if t["id"] == tag_id:
			return t
	return null


# A deal's ask: the hand's template bindings and chosen tags, or its rule's
# bindings, plus the implicit home binding. Returns the ask
# descriptor {"box", "hand", "condition"?, "bound_tags", "ask_names"} or
# {"error": message}.
func _ask_for_hand(hand: Dictionary, box: Dictionary) -> Dictionary:
	var bound_tags := {}
	var ask_names := {}
	var condition = null
	if hand.has("template"):
		var template = _engine._templates_by_id.get(hand["template"])
		if template == null:
			return {"error": 'hand "%s": unknown template "%s"' % [StoryletBundle.effective_game_id(hand), hand["template"]]}
		for group_id in template.get("bindings", {}):
			bound_tags[group_id] = template["bindings"][group_id]
		_bind_own(hand, hand.get("chosen", {}), bound_tags, ask_names)
		condition = template.get("condition")
	else:
		var rule: Dictionary = hand.get("rule", {})
		_bind_own(hand, rule.get("bindings", {}), bound_tags, ask_names)
		condition = rule.get("condition")
	bound_tags[StoryletBundle.PLACE_GROUP] = hand["id"]
	_bind_state_groups(box, bound_tags, ask_names)
	var ask := {"box": box, "hand": hand, "bound_tags": bound_tags, "ask_names": ask_names}
	if condition != null:
		ask["condition"] = condition
	return ask


# A hand's own bindings: a template hand's chosen tags, or its rule's
# bindings. Each binds its group and NAMES it on the ask, whichever of the two
# it came from: a card reading @hand.<group> must not care HOW the group got
# bound. A hole filled from a property rather than with a tag is resolved now,
# before the @hand bag is put together.
func _bind_own(hand: Dictionary, bindings: Dictionary, bound_tags: Dictionary, ask_names: Dictionary) -> void:
	for group_id in bindings:
		var tag_id = bindings[group_id]
		if StoryletBundle.is_hole_ref(str(tag_id)):
			_fill_hole_from_property(hand, group_id, str(tag_id), bound_tags, ask_names)
			continue
		bound_tags[group_id] = tag_id
		var found = _engine._groups_by_id.get(group_id)
		if found != null:
			var tag = _tag_by_id(found["group"], tag_id)
			if tag != null:
				ask_names[StoryletBundle.effective_game_id(found["group"])] = StoryletBundle.effective_game_id(tag)


# A peek's ask: raw criteria ({group gameId: tag gameId}), bindings only, with no
# condition. Same result shape as _ask_for_hand.
func _ask_for_peek(box: Dictionary, criteria: Dictionary) -> Dictionary:
	var bound_tags := {}
	var ask_names := {}
	for group_ref in criteria:
		var tag_ref: String = str(criteria[group_ref])
		if group_ref == StoryletBundle.PLACE_GROUP:
			var hand = _engine._hands_by_game_id.get(tag_ref)
			if hand == null:
				hand = _engine._hands_by_id.get(tag_ref)
			if hand == null:
				return {"error": 'peek: unknown hand "%s" in home criteria' % tag_ref}
			bound_tags[StoryletBundle.PLACE_GROUP] = hand["hand"]["id"]
			continue
		var found = _group_in_box(box, group_ref)
		if found == null:
			return {"error": 'peek: unknown tag group "%s" in box "%s"' % [group_ref, StoryletBundle.effective_game_id(box)]}
		var tag = _tag_by_game_id(found, tag_ref)
		if tag == null:
			tag = _tag_by_id(found, tag_ref)
		if tag == null:
			return {"error": 'peek: unknown tag "%s" in group "%s"' % [tag_ref, StoryletBundle.effective_game_id(found)]}
		bound_tags[found["id"]] = tag["id"]
		ask_names[StoryletBundle.effective_game_id(found)] = StoryletBundle.effective_game_id(tag)
	_bind_state_groups(box, bound_tags, ask_names)
	return {"box": box, "bound_tags": bound_tags, "ask_names": ask_names}


# Fill one hole from the property its value names: the hand that moves.
#
# The rules are _bind_state_groups' below, applied per HOLE instead of per
# group: resolved at ask time, and a value naming no tag leaves the hole
# UNBOUND (a wildcard) with a diagnostic rather than dealing a silently empty
# hand. What's added is the @hand scope: the asking hand's OWN declared state,
# read from the flow's merged view, so a shared declaration moves the hole for
# every flow and a per-flow one moves it for this flow alone.
#
# Read BEFORE the @hand bag is put together, which is what makes it safe: the
# bag a card sees is built from the bound tags, so resolving a hole from it
# would be circular. A hand's own declarations aren't.
func _fill_hole_from_property(hand: Dictionary, group_id: String, ref: String,
		bound_tags: Dictionary, ask_names: Dictionary) -> void:
	var found = _engine._groups_by_id.get(group_id)
	var group_name := StoryletBundle.effective_game_id(found["group"]) if found != null else group_id
	var where := "hand %s, tag group %s" % [StoryletBundle.effective_game_id(hand), group_name]
	var parsed := StoryletBundle.parse_hole_ref(ref)
	if parsed.is_empty():
		_emit({"type": "diagnostic", "where": where, "message": '"%s" is not a @hand, @world or @story property reference' % ref})
		return
	if found == null:
		_emit({"type": "diagnostic", "where": where, "message": '"%s" fills a tag group that is not in this box' % ref})
		return
	var value = null
	if parsed["scope"] == "hand":
		# The merged view: shared under the flow's own, names disjoint.
		value = _values_of("hand", hand["id"]).get(parsed["name"])
	else:
		# Resolve without get_property, which push_error()s on a missing name:
		# an undeclared reference is a diagnostic on the trace, not engine noise.
		var r := _resolve_path("%s.%s" % [parsed["scope"], parsed["name"]])
		if not r.has("error"):
			value = r["value"]
	if value == null:
		_emit({"type": "diagnostic", "where": where, "message": '"%s" names a property that is not declared' % ref})
		return
	var wanted := _js_text(value)
	var tag = null
	for t in found["group"].get("tags", []):
		if StoryletBundle.effective_game_id(t) == wanted:
			tag = t
			break
	if tag == null:
		_emit({"type": "diagnostic", "where": where,
			"message": '%s is "%s", which is not one of the tags of "%s"' % [ref, wanted, group_name]})
		return
	bound_tags[group_id] = tag["id"]
	ask_names[group_name] = StoryletBundle.effective_game_id(tag)


# A value as the text a tag gameId is matched against, by JS String(): a number
# in JS form ("2", where str(2.0) is "2.0") and a flags list joined with ","
# (["act1"] is "act1"). Read by a boundBy and by a property-filled hole.
static func _js_text(value) -> String:
	if value is Array:
		var parts := PackedStringArray()
		for x in value:
			parts.append(_js_text(x))
		return ",".join(parts)
	if value is float or value is int:
		return StoryletValues.js_number(float(value))
	if value is bool:
		return "true" if value else "false"
	return str(value)


## A boundBy's property name, compiled once (as _change_target_re is) rather
## than for every state-bound group of every ask. \z, not $: PCRE's $ matches
## before a trailing newline too, and JS's does not.
static var _bound_by_name_re := RegEx.create_from_string("^[a-z][a-z0-9_-]*\\z")


# Bind every state-bound group in the box from the property it names. Runs
# after the hand's own bindings and never overwrites one: an explicit binding
# beats a default. A value naming no tag leaves the group UNBOUND (a wildcard)
# with a diagnostic, because a silently empty hand reads as content that does
# not exist.
func _bind_state_groups(box: Dictionary, bound_tags: Dictionary, ask_names: Dictionary) -> void:
	# The box's own groups and, when it is on the project map, the map's group:
	# a `boundBy` there binds in every box on the map.
	for group in StoryletBundle.groups_of_box(_engine._bundle, box):
		var bound_by = group.get("boundBy")
		if bound_by == null or str(bound_by).is_empty() or bound_tags.has(group["id"]):
			continue
		var ref := str(bound_by)
		var where := "tag group %s" % StoryletBundle.effective_game_id(group)
		var dot := ref.find(".")
		var scope := ref.substr(1, dot - 1) if ref.begins_with("@") and dot > 0 else ""
		var name := ref.substr(dot + 1) if dot > 0 else ""
		# The NAME is checked too, not just the scope word, as every runtime
		# checks it: ^@(world|story)\.([a-z][a-z0-9_-]*)$. The compiler applies
		# the same rule, so only a hand-edited or foreign-produced bundle can
		# reach this, which is exactly when the four should still agree.
		if (scope != "world" and scope != "story") or not _bound_by_name_re.search(name):
			_emit({"type": "diagnostic", "where": where, "message": 'boundBy "%s" is not a @world or @story property reference' % ref})
			continue
		# Resolve without get_property, which push_error()s on a missing name:
		# an undeclared boundBy is a diagnostic on the trace, not engine noise.
		var r := _resolve_path("%s.%s" % [scope, name])
		if r.has("error"):
			_emit({"type": "diagnostic", "where": where, "message": 'boundBy "%s" names a property that is not declared' % ref})
			continue
		var value = r["value"]
		var wanted := _js_text(value)
		var tag = null
		for t in group.get("tags", []):
			if StoryletBundle.effective_game_id(t) == wanted:
				tag = t
				break
		if tag == null:
			_emit({"type": "diagnostic", "where": where, "message": '%s is "%s", which is not one of its tags' % [ref, wanted]})
			continue
		bound_tags[group["id"]] = tag["id"]
		ask_names[StoryletBundle.effective_game_id(group)] = StoryletBundle.effective_game_id(tag)


# --- @hand composition ------------------------------------------------------------

# The composed @hand for one ask: {"bag": name -> value, "sources": name ->
# {"kind": "value"|"hand"|"criteria", "id"?}, "bound_tags"}. Later layers
# shadow earlier; a re-set keeps its slot (Dictionary insertion order matches
# JS object semantics, verified).
func _build_hand_env(ask: Dictionary) -> Dictionary:
	var bag := {}
	var sources := {}

	# 1. Tag properties of every bound tag (home binds a hand, not a tag) -
	#    the MERGED view: shared under the flow's own, names disjoint.
	for group_id in ask["bound_tags"]:
		if group_id == StoryletBundle.PLACE_GROUP:
			continue
		var tag_id = ask["bound_tags"][group_id]
		var tag_values := _values_of("value", tag_id)
		for prop_name in tag_values:
			bag[prop_name] = tag_values[prop_name]
			sources[prop_name] = {"kind": "value", "id": tag_id}
	# 2. Hand properties, when the ask is a deal.
	if ask.has("hand"):
		var hand_values := _values_of("hand", ask["hand"]["id"])
		for prop_name in hand_values:
			bag[prop_name] = hand_values[prop_name]
			sources[prop_name] = {"kind": "hand", "id": ask["hand"]["id"]}
	# 3. Chosen tags / criteria, by group name (the tag's gameId as value).
	for name in ask["ask_names"]:
		bag[name] = ask["ask_names"][name]
		sources[name] = {"kind": "criteria"}
	return {"bag": bag, "sources": sources, "bound_tags": ask["bound_tags"]}


# --- the ask ---------------------------------------------------------------------

# The claims ledger, worked out from the board: card id -> holding hands.
func _claims() -> Dictionary:
	var counts := {}
	for hand_id in _board_contents:
		for id in _board_contents[hand_id]:
			counts[id] = counts.get(id, 0) + 1
	return counts


## Every card id on THIS flow's board, one entry per holding hand. The engine sums these across live flows for
## the shared ledger.
func held_card_ids() -> Array:
	var out: Array = []
	for hand_id in _board_contents:
		for id in _board_contents[hand_id]:
			out.append(id)
	return out


## The world's claims ledger, or an empty one when the bundle shares nothing, which is most bundles: the ledger
## walks every live flow's whole board, and an empty Dictionary answers every question the same way a computed
## one would.
func _world_claims() -> Dictionary:
	return _engine.shared_claims() if _engine._has_shared else {}


# Run one ask: the availability checks, then the ranking. `claimed(card, shared)` makes the claims check for
# one card, last, returning the verdict that refused it or "" for available. `trace` (an Array when something
# is listening, else null) collects each card's verdict. `held` (card id -> count, or null) is what the hand
# being dealt holds: those cards win ties, so a re-ranking deal never swaps one for an equal. Returns
# {"ordered": Array of card entries, "hand_env"}.
func _run_ask(ask: Dictionary, claimed: Callable, trace, held = null) -> Dictionary:
	var box: Dictionary = ask["box"]
	var hand_env := _build_hand_env(ask)
	# The hand's condition is the same for every card, so it's evaluated once.
	if not _passes(ask.get("condition"), _eval_ctx(box, null, hand_env), "hand", ask.get("hand")):
		return {"ordered": [], "hand_env": hand_env}
	var scored := _score_cards(box, hand_env, _deck_gates(box, hand_env), claimed, trace)
	Dealing.rank_scored(scored, held, _prng)
	if trace != null:
		for s in scored:
			trace.append({"id": StoryletBundle.effective_game_id(s["entry"]["card"]), "verdict": "dealt", "priority": s["priority"], "specificity": s["spec"]})
	var ordered: Array = []
	for s in scored:
		ordered.append(s["entry"])
	return {"ordered": ordered, "hand_env": hand_env}


# Each deck's gate, by deck id: evaluated once per ask, in deck order.
func _deck_gates(box: Dictionary, hand_env: Dictionary) -> Dictionary:
	var gate_ok := {}
	for deck in box["decks"]:
		gate_ok[deck["id"]] = _passes(deck.get("condition"), _eval_ctx(box, deck, hand_env), "deck", deck)
	return gate_ok


# Every card the ask can deal, scored, in deck and card order: {"entry", "priority", "spec", "index"} each. A
# card that isn't available gets its verdict on the trace instead.
func _score_cards(box: Dictionary, hand_env: Dictionary, gate_ok: Dictionary, claimed: Callable, trace) -> Array:
	var turn_now: float = _turn_counts.get(box["id"], 0.0)
	var bound_tags: Dictionary = hand_env["bound_tags"]
	var scored: Array = []
	for deck in box["decks"]:
		# ONE context per deck, not per card: box, deck and hand_env don't vary inside this loop, and a condition
		# only reads.
		var ctx := _eval_ctx(box, deck, hand_env)
		var deck_shared: bool = bool(deck.get("shared", false))
		for card in deck["cards"]:
			var shared := Dealing.card_is_shared(card, deck_shared)
			var reason := _unavailable(card, shared, gate_ok[deck["id"]], turn_now, bound_tags, ctx)
			if reason == "":
				reason = claimed.call(card, shared)   # the claims check, last
			if reason != "":
				_verdict(trace, card, reason)
				continue
			var priority = _priority_of(card, ctx)
			if priority == null:
				_verdict(trace, card, "priority")
				continue
			scored.append({
				"entry": {"card": card, "deck": deck, "box": box},
				"priority": priority,
				"spec": _specificity_of(card, box, ctx),
				"index": scored.size(),
			})
	return scored


# Why a card isn't available to an ask, before the claims check: the first check it fails, in the order
# deck-gate, taken, cooldown, tags, condition, or "" when it passes them all. A deal's fill and its eviction
# pass ask the same checks in the same order. "taken" (out of the world through somebody's shared one-shot)
# comes before this flow's own clock, because "cooldown" would point the reader at a turn counter that has
# nothing to do with it.
func _unavailable(card: Dictionary, shared: bool, gate_open: bool, turn_now: float, bound_tags: Dictionary, ctx: Dictionary) -> String:
	if not gate_open:
		return "deck-gate"
	if shared and _engine.is_taken(card["id"]):
		return "taken"
	if float(_cooldowns.get(card["id"], 0.0)) > turn_now:
		return "cooldown"
	if not Dealing.tags_match(card, bound_tags, _required_groups):
		return "tags"
	if card.has("condition") and not _passes(card["condition"], ctx, "card", card):
		return "condition"
	return ""


# A card's priority, or null when its priority expression can't be ranked: an evaluation error (reported as
# a diagnostic) or a value that isn't a number.
func _priority_of(card: Dictionary, ctx: Dictionary) -> Variant:
	var raw_priority = card.get("priority", 0)
	if not (raw_priority is Dictionary):
		return float(raw_priority)
	var v = _eval(raw_priority, ctx)
	if StoryletExpression.is_error(v):
		if _tracing():
			_emit({"type": "diagnostic", "where": "card %s priority" % str(card.get("gameId", card["id"])), "message": v.message})
		return null
	# NaN is a number to is_number and no rank to a sort: Inf - Inf, an overflow or a host value gets here.
	if not StoryletValues.is_number(v) or is_nan(float(v)):
		return null
	return float(v)


# How specific a card's condition is, counted over the parts of it that hold now; 0 when the box doesn't rank
# by specificity or the card has no condition.
func _specificity_of(card: Dictionary, box: Dictionary, ctx: Dictionary) -> int:
	if not box["ranking"].get("specificity", true) or not card.has("condition"):
		return 0
	var node = card["condition"].get("ast")
	if not (node is Array):
		return 0
	var truthy := func(n: Array) -> bool:
		var r = StoryletExpression.evaluate(n, ctx, _dialect)
		if StoryletExpression.is_error(r):
			return false
		return StoryletValues.condition_passes(r)
	return StoryletSpecificity.matched_specificity(node, truthy)


# How many of `size` ranked cards a peek capped at `n` lists, as JS's
# `slice(0, Math.max(n, 0))` reads the cap: null and NaN are nothing, INF is
# everything, a fraction truncates.
static func _peek_cap(n, size: int) -> int:
	if n == null or not StoryletValues.is_number(n) or is_nan(float(n)):
		return 0
	var cap := float(n)
	if cap >= float(size):
		return size
	return maxi(int(cap), 0)


# The trace names cards by gameId, so this takes the CARD rather than an id:
# every call site has one in hand, and taking an id is how internal ids and
# gameIds get mixed.
static func _verdict(trace, card: Dictionary, v: String) -> void:
	if trace != null:
		trace.append({"id": StoryletBundle.effective_game_id(card), "verdict": v})


# Flip eligible-but-not-taken trace entries to "capped". `taken` is keyed by
# GAMEID, as the trace rows are: the two must move together or every
# dealt card silently reads as capped.
static func _cap_trace(trace: Array, taken: Dictionary) -> void:
	for entry in trace:
		if entry["verdict"] == "dealt" and not taken.has(entry["id"]):
			entry["verdict"] = "capped"


# A card view in a dealt hand or a peeked list. Carries NO outcome
# availability: ask outcomes() for current truth. Fields and
# extension values ride out raw, absent when the card has none. Fields are the
# game's own copy; extension values are the bundle's own, READ-ONLY.
func _view(entry: Dictionary) -> Dictionary:
	var card: Dictionary = entry["card"]
	var v := {"id": card["id"], "gameId": StoryletBundle.effective_game_id(card)}
	if card.has("title"):
		v["title"] = card["title"]
	if card.has("purpose"):
		v["purpose"] = card["purpose"]
	if card.has("fields"):
		v["fields"] = _copy(card["fields"])
	if card.has("extensions"):
		# NOT copied: extension values are the extension runtime's data, read-only
		# by contract, and can be large, so a copy per deal would charge every
		# game for a mistake good readers don't make, as Patter's don't. Changing
		# them changes them for every later deal.
		v["extensions"] = card["extensions"]
	return v


# A deep copy of the fields a view hands out. The bundle's own maps are shared
# by every deal and every engine on it, so a game changing what it was handed
# must never change them.
static func _copy(value: Variant) -> Variant:
	if value is Dictionary or value is Array:
		return value.duplicate(true)
	return value


func _hand_capacity(hand: Dictionary) -> float:
	# The hand's own override first: a count or "unbounded", as on a template
	# or a rule (1.1.0).
	var declared = hand.get("slots")
	if declared != null:
		pass  # the override stands
	elif hand.has("template"):
		var template = _engine._templates_by_id.get(hand["template"])
		if template != null:
			declared = template.get("slots")
	else:
		declared = hand.get("rule", {}).get("slots")
	if declared == null or (declared is String and declared == "unbounded"):
		return INF
	return float(declared)


func _resolve_hand(ref: String) -> Variant:
	var found = _engine._hands_by_game_id.get(ref)
	if found == null:
		found = _engine._hands_by_id.get(ref)
	return found


# A box by gameId, else by internal id; null when neither names one. Untyped:
# board() passes its argument straight through, whatever the host gave it.
func _resolve_box(box_ref) -> Variant:
	var box = _engine._boxes_by_game_id.get(box_ref)
	if box == null:
		box = _engine._boxes_by_id.get(box_ref)
	return box


# --- host surface ----------------------------------------------------------------

## Look at the top of the stock through raw tag criteria: claims
## respected, nothing registered, nothing left behind but the trace line. You
## can never play a card you only peeked. Returns {"box": gameId, "cards":
## Array of card views}; a bad reference push_errors and adds "error".
##
## `n` caps the list. Left out it's INF, no cap; a negative cap and a null
## one return nothing, as JS's `slice(0, Math.max(n, 0))` reads them.
func peek(box_ref: String, criteria: Dictionary = {}, n = INF) -> Dictionary:
	_last_error = ""
	if _closed:
		var closed_msg := _closed_message()
		_refuse("peek", closed_msg)
		return {"box": box_ref, "cards": [], "error": closed_msg}
	var box = _resolve_box(box_ref)
	if box == null:
		var msg := 'unknown box "%s"' % box_ref
		_refuse("peek", msg)
		return {"box": box_ref, "cards": [], "error": msg}
	var ask := _ask_for_peek(box, criteria)
	if ask.has("error"):
		_refuse("peek", ask["error"])
		return {"box": StoryletBundle.effective_game_id(box), "cards": [], "error": ask["error"]}
	var claim_counts := _claims()
	var world_claims := _world_claims()
	var trace = [] if _tracing() else null
	var claimed := func(card: Dictionary, shared: bool) -> String: return Dealing.claim_verdict(card, shared, claim_counts, world_claims)
	# A peek draws nothing: its tie shuffle and any random() in a condition run on a throwaway COPY of the flow's
	# generator, so any number of peeks leaves the next deal as it was, and a peek still answers as a deal would
	# now. The host reads _prng live (_host_next_random), which is what the swap relies on.
	var own := _prng
	_prng = StoryletMulberry32.new(own.state())
	var res := _run_ask(ask, claimed, trace)
	_prng = own
	var ordered: Array = res["ordered"]
	var listed := ordered.slice(0, _peek_cap(n, ordered.size()))
	if trace != null:
		var taken := {}
		for e in listed:
			taken[StoryletBundle.effective_game_id(e["card"])] = true
		_cap_trace(trace, taken)
		_emit({"type": "peek", "box": StoryletBundle.effective_game_id(box), "criteria": criteria.duplicate(), "cards": trace}, _turn_counts.get(box["id"], 0.0))
	var cards: Array = []
	for e in listed:
		cards.append(_view(e))
	return {"box": StoryletBundle.effective_game_id(box), "cards": cards}


## Refresh one hand; returns its new shape (Array of card views).
func deal(hand_ref: String) -> Array:
	_last_error = ""
	if _closed:
		_refuse("deal", _closed_message())
		return []
	var found = _resolve_hand(hand_ref)
	if found == null:
		_refuse("deal", 'unknown hand "%s"' % hand_ref)
		return []
	return deal_many([hand_ref]).get(StoryletBundle.effective_game_id(found["hand"]), [])


## Drop the cards a hand holds that are no longer available to it, as a deal
## does before it fills, and say which went and why: [{"card", "reason"}], the
## card by gameId. The deal's first pass, and the load's check of what it put
## back (drop_unqualified). The hand's ask error, as a String, when there is no
## ask to check against; the board is then left as it was.
func _evict_unavailable(hand: Dictionary, box: Dictionary) -> Variant:
	var ask := _ask_for_hand(hand, box)
	if ask.has("error"):
		return str(ask["error"])
	var hand_env := _build_hand_env(ask)
	var condition_ok := _passes(ask.get("condition"), _eval_ctx(box, null, hand_env), "hand", hand)
	var gate_ok := {}
	# ONE context per deck, kept for the card conditions below as _score_cards keeps its own.
	var deck_ctxs := {}
	for deck in box["decks"]:
		var deck_ctx := _eval_ctx(box, deck, hand_env)
		deck_ctxs[deck["id"]] = deck_ctx
		gate_ok[deck["id"]] = _passes(deck.get("condition"), deck_ctx, "deck", deck)
	var turn_now: float = _turn_counts.get(box["id"], 0.0)
	var survivors: Array = []
	# The card is named by gameId. A card the build no longer has (the "vanished" reason below) has no gameId
	# left, so it's named by the id the board carries, as a load report names it.
	var evicted: Array = []
	for card_id in _board_contents.get(hand["id"], []):
		var reason := ""
		if not condition_ok:
			reason = "hand-condition"
		else:
			var entry = _engine._cards_by_id.get(card_id)
			# Gone from the build, or its deck is in ANOTHER box now (a load, resume or hot swap into an edited
			# build): either way it's gone from this hand's box.
			if entry == null or entry["box"]["id"] != box["id"]:
				reason = "vanished"
			else:
				var deck_id: String = entry["deck"]["id"]
				var shared := Dealing.card_is_shared(entry["card"], bool(entry["deck"].get("shared", false)))
				reason = _unavailable(entry["card"], shared, gate_ok[deck_id], turn_now, hand_env["bound_tags"], deck_ctxs[deck_id])
		if reason == "":
			survivors.append(card_id)
		else:
			var known = _engine._cards_by_id.get(card_id)
			evicted.append({"card": StoryletBundle.effective_game_id(known["card"]) if known != null else card_id,
				"reason": reason})
	_board_contents[hand["id"]] = survivors
	return evicted


## @internal - after a load puts this flow's board back, drop every held card
## that no longer qualifies, as a deal would: a save from before a content edit
## can put back a card whose condition is now false. Every hand, in id order, on a
## copy of the flow's generator, so the check draws nothing and the next deal
## is exactly what it would have been. Returns [{"hand", "card", "reason"}],
## hand and card by gameId; emits no trace events.
func drop_unqualified() -> Array:
	var own := _prng
	_prng = StoryletMulberry32.new(own.state())
	var out: Array = []
	var ids: Array = _engine._hands_by_id.keys()
	ids.sort()
	for hand_id in ids:
		var found: Dictionary = _engine._hands_by_id[hand_id]
		var evicted = _evict_unavailable(found["hand"], found["box"])
		if evicted is String:
			continue   # the next deal reports it
		for e in evicted:
			out.append({"hand": StoryletBundle.effective_game_id(found["hand"]), "card": e["card"], "reason": e["reason"]})
	_prng = own
	return out


## Re-deal several hands, or all of them: shuffle the hand order (for
## fairness), evict, seed the ledger from what survives, fill in order. Returns
## the dealt slice, the new contents of exactly the hands this call dealt,
## keyed by hand gameId (board() stays the whole-board read).
func deal_many(hand_refs = null) -> Dictionary:
	_last_error = ""
	if _closed:
		_refuse("deal_many", _closed_message())
		return {}
	var refs: Array = []
	if hand_refs == null:
		refs = _engine._hands_by_id.keys()
		refs.sort()
	else:
		for r in hand_refs:
			refs.append(str(r))
	var dealt: Array = []
	for ref in refs:
		var found = _resolve_hand(ref)
		if found == null:
			_refuse("deal_many", 'unknown hand "%s"' % ref)
			return {}
		dealt.append(found)
	StoryletMulberry32.shuffle_in_place(dealt, _prng)
	_evict_dealt(dealt)
	var claim_counts := _claims()
	# Taken once for the whole batch and kept in step with the local ledger as each hand fills, so two hands in
	# the SAME deal can't both take the last shared copy.
	var world_claims := _world_claims()
	for f in dealt:
		var trace = _fill_hand(f["hand"], f["box"], claim_counts, world_claims)
		if trace != null:
			_emit({"type": "deal", "hand": StoryletBundle.effective_game_id(f["hand"]), "cards": trace}, _turn_counts.get(f["box"]["id"], 0.0))
	var out := {}
	for f in dealt:
		var ids: Array = _board_contents.get(f["hand"]["id"], [])
		var views: Array = []
		for id in ids:
			views.append(_view(_engine._cards_by_id[id]))
		out[StoryletBundle.effective_game_id(f["hand"])] = views
	# Keyed as a JS object orders it: an integer-like hand gameId first.
	return Keys.js_ordered(out)


# A deal's first pass: drop the cards each hand holds that are no longer available to it (the claims check
# aside, which a hand's own cards never fail). Trace events fire after the state they report has landed, so a
# handler reading the board sees the eviction.
func _evict_dealt(dealt: Array) -> void:
	for f in dealt:
		var hand: Dictionary = f["hand"]
		var box: Dictionary = f["box"]
		var evicted = _evict_unavailable(hand, box)
		if evicted is String:
			_refuse("deal_many", evicted)
			continue
		if _tracing():
			var turn_now: float = _turn_counts.get(box["id"], 0.0)
			for e in evicted:
				_emit({"type": "evict", "hand": StoryletBundle.effective_game_id(hand), "card": e["card"], "reason": e["reason"]}, turn_now)


# Fill one hand. A deal makes the hand right: it ranks everything eligible, the cards it holds included, and
# the hand becomes the top of that ranking, full or not. A held card wins a tie, so an equal card never
# displaces it; one a better card displaces goes back to the stock, "outranked". At most `inOneHand` copies in
# this hand; in one hand of this flow at a time unless the card says any (or, from an older bundle,
# `copies`); at most `sharedCopies` hands anywhere. The two ledgers are kept in step for the next hand.
# Returns the hand's trace for its deal event, which deal_many emits straight after, or null when nothing is
# listening.
func _fill_hand(hand: Dictionary, box: Dictionary, claim_counts: Dictionary, world_claims: Dictionary) -> Variant:
	var held: Array = _board_contents.get(hand["id"], [])
	var ask := _ask_for_hand(hand, box)
	if ask.has("error"):
		return null   # already reported in the eviction pass
	var own := {}
	for id in held:
		own[id] = own.get(id, 0) + 1
	var trace = [] if _tracing() else null
	var claimed := func(card: Dictionary, shared: bool) -> String: return Dealing.claim_verdict(card, shared, claim_counts, world_claims, float(own.get(card["id"], 0)))
	var ordered: Array = _run_ask(ask, claimed, trace, own)["ordered"]
	var top := Dealing.top_of_ranking(held, ordered, _hand_capacity(hand))
	var next_contents: Array = top["next"]
	_board_contents[hand["id"]] = next_contents
	for id in held:
		claim_counts[id] = claim_counts.get(id, 1) - 1
		world_claims[id] = world_claims.get(id, 1) - 1
	for id in next_contents:
		claim_counts[id] = claim_counts.get(id, 0) + 1
		world_claims[id] = world_claims.get(id, 0) + 1
	# Emitted after the hand is set: a handler reading board() sees the deal.
	if trace != null:
		var turn_now: float = _turn_counts.get(box["id"], 0.0)
		for id in top["outranked"]:
			_emit({"type": "evict", "hand": StoryletBundle.effective_game_id(hand), "card": StoryletBundle.effective_game_id(_engine._cards_by_id[id]["card"]), "reason": "outranked"}, turn_now)
		var taken := {}
		for id in next_contents:
			taken[StoryletBundle.effective_game_id(_engine._cards_by_id[id]["card"])] = true
		_cap_trace(trace, taken)
	return trace


## The board: current hand contents, in dealt order, keyed by hand gameId.
## Read it for what's out; peek the stock for what could come.
##
## box_ref (a box gameId or id) narrows the read to that box's hands, in the
## same shape and the same order: "give me the barks hands" is a common host
## query, and boxes are how a game separates its storylet systems, so the
## grouping belongs here rather than in every host. An unknown box
## push_errors and returns {} (as deal_many does on an unknown hand).
## `box_ref` defaults to NULL, not "": an empty string isn't a box name in any
## runtime, so `board("")` is refused as an unknown box, and a host passing one
## out of blank config learns that rather than silently getting everything.
## Unity uses an overload pair for the same reason; GDScript has null.
func board(box_ref = null) -> Dictionary:
	_last_error = ""
	if _closed:
		_refuse("board", _closed_message())
		return {}
	var keep := ""
	if box_ref != null:
		var box = _resolve_box(box_ref)
		if box == null:
			_refuse("board", 'unknown box "%s"' % box_ref)
			return {}
		keep = box["id"]
	var out := {}
	for hand_id in _board_contents:
		var found: Dictionary = _engine._hands_by_id[hand_id]
		if keep != "" and found["box"]["id"] != keep:
			continue
		var views: Array = []
		for id in _board_contents[hand_id]:
			views.append(_view(_engine._cards_by_id[id]))
		out[StoryletBundle.effective_game_id(found["hand"])] = views
	# Keyed as a JS object orders it, as deal_many is.
	return Keys.js_ordered(out)


# Resolve a played/inspected card within a hand on the board. Returns
# {"entry", "ask"} or {"error": message}.
func _resolve_dealt(card_id: String, hand_ref: String) -> Dictionary:
	var entry = _engine._cards_by_id.get(card_id)
	if entry == null:
		entry = _engine._cards_by_game_id.get(card_id)
	if entry == null:
		return {"error": 'unknown card "%s"' % card_id}
	var found = _resolve_hand(hand_ref)
	if found == null:
		return {"error": 'unknown hand "%s"' % hand_ref}
	if not (_board_contents.get(found["hand"]["id"], []) as Array).has(entry["card"]["id"]):
		return {"error": 'card "%s" is not dealt to hand "%s"' % [StoryletBundle.effective_game_id(entry["card"]), StoryletBundle.effective_game_id(found["hand"])]}
	var ask := _ask_for_hand(found["hand"], found["box"])
	if ask.has("error"):
		return {"error": ask["error"]}
	return {"entry": entry, "ask": ask}


## Outcome availability, evaluated against CURRENT state on every ask, never a
## snapshot from the deal. Returns Array of {"id", "gameId",
## "title"?, "purpose"?, "fields"?, "extensions"?, "available"}; a bad reference
## push_errors and returns []. "fields" is the outcome's game data, declared by
## the box's outcomeFields, and "extensions" its Storylet extension values by
## extension id, both handed over exactly as the bundle wrote them: the fields
## a copy, the extension values the bundle's own, READ-ONLY.
func outcomes(card_id: String, from_hand: String) -> Array:
	_last_error = ""
	if _closed:
		_refuse("outcomes", _closed_message())
		return []
	var rd := _resolve_dealt(card_id, from_hand)
	if rd.has("error"):
		_refuse("outcomes", rd["error"])
		return []
	var entry: Dictionary = rd["entry"]
	var ctx := _eval_ctx(entry["box"], entry["deck"], _build_hand_env(rd["ask"]))
	var out: Array = []
	for o in entry["card"]["outcomes"]:
		var view := {"id": o["id"], "gameId": StoryletBundle.effective_game_id(o)}
		if o.has("title"):
			view["title"] = o["title"]
		if o.has("purpose"):
			view["purpose"] = o["purpose"]
		if o.has("fields"):
			view["fields"] = _copy(o["fields"])
		if o.has("extensions"):
			view["extensions"] = o["extensions"]   # read-only, as a dealt card's
		view["available"] = _passes(o.get("condition"), ctx, "outcome", o, entry["card"])
		out.append(view)
	return out


## Apply an outcome: the card must sit in a hand on the board
## (you never play a card from inside the deck). Options: {"advance_turns":
## float} overrides settings.playAdvancesTurns. Returns "" on success or the
## error message. A gated-shut outcome, a change expression that fails or a
## bad reference is refused before anything changes.
##
## A card with NO outcomes is played with none, named as "" (the one spelling
## every runtime can express): a masthead, a notice, a codex entry, whose play
## means "shown". It is everything a play is except the writes: the play log
## and the history functions count it, the box's turn moves by the usual rule,
## the redraw rests it and it leaves its hand. "" on a card that has outcomes is
## refused, and so is a named outcome on a card with none.
func play(card_id: String, outcome_game_id: String, from_hand: String, opts: Dictionary = {}) -> String:
	_last_error = _play(card_id, outcome_game_id, from_hand, opts)
	return _last_error


func _play(card_id: String, outcome_game_id: String, from_hand: String, opts: Dictionary) -> String:
	if _closed:
		var closed_msg := _closed_message()
		_refuse("play", closed_msg)
		return closed_msg
	for key in opts:
		if not PLAY_OPTION_KEYS.has(key):
			var msg := 'unknown play option "%s" (valid: %s)' % [key, ", ".join(PLAY_OPTION_KEYS)]
			_refuse("play", msg)
			return msg
	var rd := _resolve_dealt(card_id, from_hand)
	if rd.has("error"):
		# A bad reference is a programmer's mistake, which push_errors as well as returning (the rule at the head
		# of this file), as outcomes() does for the same resolve. The refusals below are part of play: returned
		# only.
		_refuse("play", rd["error"])
		return rd["error"]
	var entry: Dictionary = rd["entry"]
	var ask: Dictionary = rd["ask"]
	var found := _outcome_of(entry["card"], outcome_game_id)
	if found.has("error"):
		return found["error"]
	var outcome = found["outcome"]
	var hand_env := _build_hand_env(ask)
	var ctx := _eval_ctx(entry["box"], entry["deck"], hand_env)
	if outcome != null and not _passes(outcome.get("condition"), ctx, "outcome", outcome, entry["card"]):
		return 'outcome "%s" on "%s" is gated shut' % [outcome_game_id, StoryletBundle.effective_game_id(entry["card"])]
	# The played card's box's clock moves, worked out up front so the play and its writes log as one action
	# with one turn stamp. A call that names advance_turns gets what it asked for.
	var new_turn: float = float(_turn_counts.get(entry["box"]["id"], 0.0)) \
		+ float(opts.get("advance_turns", _turns_per_play(entry["box"])))
	var refused := _apply_changes({} if outcome == null else outcome.get("changes", {}), entry, hand_env, ctx, new_turn)
	if refused != "":
		return refused
	var outcome_id: String = "" if outcome == null else StoryletBundle.effective_game_id(outcome)
	_record(entry["card"], outcome_id, new_turn)
	_rest(entry, new_turn)
	# The card leaves its hand, releasing its claim.
	_take_from_hand(ask["hand"]["id"], entry["card"]["id"])
	_turn_counts[entry["box"]["id"]] = new_turn
	# Emitted last: a handler reading the board and the clock sees the play.
	if _tracing():
		_emit({"type": "play", "card": StoryletBundle.effective_game_id(entry["card"]), "outcome": outcome_id, "turn": new_turn}, new_turn)
	return ""


# The outcome a play names: {"outcome": the outcome, or null for a card with none played with ""}, or
# {"error"}. "" on a card that has outcomes is refused, and so is a name the card doesn't have.
func _outcome_of(card: Dictionary, outcome_game_id: String) -> Dictionary:
	var card_outcomes: Array = card["outcomes"]
	if outcome_game_id == "":
		if card_outcomes.is_empty():
			return {"outcome": null}
		var named: Array = []
		for o in card_outcomes:
			named.append(StoryletBundle.effective_game_id(o))
		return {"error": 'card "%s" has outcomes (%s); name the one played' % [StoryletBundle.effective_game_id(card), ", ".join(named)]}
	for o in card_outcomes:
		if StoryletBundle.effective_game_id(o) == outcome_game_id:
			return {"outcome": o}
	return {"error": 'card "%s" has no outcome "%s"' % [StoryletBundle.effective_game_id(card), outcome_game_id]}


# How far a play moves its box's clock when the call doesn't say. A box whose clock the game moves (`turn`
# present: a timed box, a calendar, or any beat of the game's) moves nothing: the game ticks it, and a play
# isn't a tick. Otherwise the project's playAdvancesTurns. The seconds of a timed box are never read.
func _turns_per_play(box: Dictionary) -> float:
	return 0.0 if box.has("turn") else float(_engine._bundle["settings"]["playAdvancesTurns"])


# An outcome's writes, all or nothing (writes.gd): every target is resolved and checked first, so a refusal the
# engine can know in advance lands nothing and emits nothing; then every value is worked out against the state
# before the play; then the writes land. A refusal only the landing can meet puts back what the earlier writes
# replaced. The write events fire once all of them have landed. Returns "" or the refusal.
func _apply_changes(changes: Dictionary, entry: Dictionary, hand_env: Dictionary, ctx: Dictionary, new_turn: float) -> String:
	var plans: Array = []
	for target in changes:
		var plan := Writes.plan_write(_engine, _stores, target, entry, hand_env)
		if plan.has("error"):
			return plan["error"]
		plans.append(plan)
	var values: Array = []
	for target in changes:
		var v = _eval(changes[target], ctx)
		if StoryletExpression.is_error(v):
			return v.message
		values.append(v)
	var landed: Array = []
	for i in plans.size():
		var done := Writes.land_write(_engine, plans[i], values[i])
		if done.has("error"):
			for k in range(landed.size() - 1, -1, -1):
				Writes.undo_write(_engine, landed[k]["plan"], landed[k].get("prev"))
			return done["error"]
		done["plan"] = plans[i]
		done["value"] = values[i]
		landed.append(done)
	if _tracing():
		for l in landed:
			var evt := {"type": "write", "target": l["plan"]["target"], "path": l["plan"]["path"], "value": l["value"]}
			if l.has("prev"):
				evt["prev"] = l["prev"]
			_emit(evt, new_turn)
	return ""


# Add one play to the log and the history.
func _record(card: Dictionary, outcome_id: String, turn_stamp: float) -> void:
	var record := {
		"card": StoryletBundle.effective_game_id(card),
		"outcome": outcome_id,
		"turn": turn_stamp,
	}
	_play_log.append(record)
	_history.add(record)


# Start a card's Redraw, as a play or a discard does, from `turn_stamp`. A shared one-shot leaves the WORLD
# rather than this flow. A finite Redraw never shares, whatever the deck says: a cooldown is a turn of this
# flow's box clock, and there's no shared clock to compare it against.
func _rest(entry: Dictionary, turn_stamp: float) -> void:
	var redraw = entry["card"].get("redraw", "always")
	if redraw is String and redraw == "never":
		if Dealing.card_is_shared(entry["card"], bool(entry["deck"].get("shared", false))):
			_engine.mark_taken(entry["card"]["id"])
		else:
			_cooldowns[entry["card"]["id"]] = float(StoryletBundle.MAX_SAFE_INTEGER)
	elif StoryletValues.is_number(redraw):
		_cooldowns[entry["card"]["id"]] = turn_stamp + float(redraw)


# Take ONE copy of a card out of a hand, leaving any others in place (`inOneHand`).
func _take_from_hand(hand_id: String, card_id: String) -> void:
	var remaining: Array = (_board_contents.get(hand_id, []) as Array).duplicate()
	var at := remaining.find(card_id)
	if at >= 0:
		remaining.remove_at(at)
	_board_contents[hand_id] = remaining


## Take a card out of a hand without playing it: the player turned it down, or the game wants the room. No
## outcome, no play in the log, no move of the clock, no play count. It starts its Redraw as a play would, so a
## re-ranking deal doesn't hand it straight back: a finite Redraw waits that many turns from now, a "never"
## card is gone for good (for everyone, when it's shared), and an "always" card can come up at the next deal.
## One copy leaves, for a card the hand holds more than once. Returns "" on success or the error message; a bad
## reference push_errors as well, as play's does.
func discard(card_id: String, from_hand: String) -> String:
	_last_error = _discard(card_id, from_hand)
	return _last_error


func _discard(card_id: String, from_hand: String) -> String:
	if _closed:
		var closed_msg := _closed_message()
		_refuse("discard", closed_msg)
		return closed_msg
	var rd := _resolve_dealt(card_id, from_hand)
	if rd.has("error"):
		_refuse("discard", rd["error"])
		return rd["error"]
	var entry: Dictionary = rd["entry"]
	var ask: Dictionary = rd["ask"]
	var turn: float = float(_turn_counts.get(entry["box"]["id"], 0.0))
	_rest(entry, turn)
	_take_from_hand(ask["hand"]["id"], entry["card"]["id"])
	if _tracing():
		_emit({"type": "discard", "hand": StoryletBundle.effective_game_id(ask["hand"]), "card": StoryletBundle.effective_game_id(entry["card"]), "turn": turn}, turn)
	return ""


## Advance one box's clock: a turn is one draw-from-stock session
## for that box. Returns "" or the refusal (also push_error'd and kept for
## last_error()): an unknown box, or a closed flow, changes nothing.
func advance_turns(box_ref: String, n: float = 1.0) -> String:
	_last_error = ""
	if _closed:
		return _refuse("advance_turns", _closed_message())
	var box = _resolve_box(box_ref)
	if box == null:
		return _refuse("advance_turns", 'unknown box "%s"' % box_ref)
	var next: float = float(_turn_counts.get(box["id"], 0.0)) + n
	_turn_counts[box["id"]] = next
	if _tracing():
		_emit({"type": "turns", "box": StoryletBundle.effective_game_id(box), "turn": next}, next)
	return ""


# --- state access (host surface + test tooling) -----------------------------------

## Every box, bundle order: identity, its extension values when it carries any
## (the bundle's own, READ-ONLY, as a dealt card's), and THIS flow's clock.
func list_boxes() -> Array:
	_last_error = ""
	if _closed:
		_refuse("list_boxes", _closed_message())
		return []
	var out: Array = []
	for b in _engine._bundle["boxes"]:
		var row := {"id": b["id"], "gameId": StoryletBundle.effective_game_id(b)}
		if b.has("title"):
			row["title"] = b["title"]
		if b.has("extensions"):
			row["extensions"] = b["extensions"]   # read-only and uncopied, as a dealt card's
		row["turn"] = _turn_counts.get(b["id"], 0.0)
		out.append(row)
	return out


## THIS flow's bags with their address prefixes, for the state logger. The
## shared bags are the engine's
## list_bags; flows are rebuilt by load_game, so consumers re-enumerate.
func list_bags() -> Array:
	_last_error = ""
	if _closed:
		_refuse("list_bags", _closed_message())
		return []
	var mounts: Array = [{"prefix": "story", "bag": _stores["story"]}]
	for kind in Properties.OWNED_KINDS:
		for owner_id in _stores[kind]:
			mounts.append({"prefix": Addresses.address_of(_engine, kind, owner_id), "bag": _stores[kind][owner_id]})
	return mounts


## The flow's FULL merged view as examiner rows: the host scopes read through
## the engine's resolvers (in bundle order), then per scope the shared values
## and this flow's own.
func list_properties() -> Array:
	_last_error = ""
	if _closed:
		_refuse("list_properties", _closed_message())
		return []
	var out: Array = Scopes.host_rows(_engine)
	StoryletEngine._add_rows(out, _engine._shared["story"])
	StoryletEngine._add_rows(out, _stores["story"])
	for kind in Properties.OWNED_KINDS:
		var ids := {}
		for owner_id in _engine._shared[kind]:
			ids[owner_id] = true
		for owner_id in _stores[kind]:
			ids[owner_id] = true
		for owner_id in ids:
			var shared = _engine._shared[kind].get(owner_id)
			if shared != null:
				StoryletEngine._add_rows(out, shared)
			var own = _stores[kind].get(owner_id)
			if own != null:
				StoryletEngine._add_rows(out, own)
	return out


## Read by path: "world.x", "story.gold", "value.docks.danger",
## "box.village.heat", "deck.wares.n", "hand.the-elder.zone": the flow's merged
## view, routed by the declaration's sharing. Returns the value, or null (with
## push_error) on a bad path or undeclared property.
##
## The owner segment is the entity's GAMEID, the name it's called by everywhere
## else. Its internal id is accepted for this release and earns a `diagnostic`
## naming the address to move to; a later release refuses it.
func get_property(path: String) -> Variant:
	_last_error = ""
	if _closed:
		_refuse("get_property", _closed_message())
		return null
	path = Properties.property_path(path)
	var parts := path.split(".")
	var value = null
	if parts.size() == 2 and _engine.is_host_scope(parts[0]):
		value = _engine.host_get(parts[0], parts[1])
	elif parts.size() == 2 and parts[0] != "story" and _engine._registry.has(parts[0]):
		# Another engine's game-wide scope (`patter.gold`): every engine reads every scope.
		value = _engine._registry.get_value(parts[0], parts[1])
	elif parts.size() == 2 and parts[0] == "story":
		value = _read_story(parts[1])
	elif parts.size() == 3 and Properties.OWNED_KINDS.has(parts[0]):
		var owner := _resolve_owner(parts[0], parts[1], parts[2])
		if owner.has("error"):
			_refuse("get_property", str(owner["error"]))
			return null
		var owner_id: String = owner["id"]
		if _stores[parts[0]].get(owner_id) == null and _engine._shared[parts[0]].get(owner_id) == null:
			_refuse("get_property", 'no %s store "%s"' % [parts[0], parts[1]])
			return null
		value = _read_pair(parts[0], owner_id, parts[2])
	else:
		_refuse("get_property", 'bad property path "%s"' % path)
		return null
	if value == null:
		_refuse("get_property", 'no property at "%s"' % path)
		return null
	return value


## Write by path. A host write: silent under the firing rule, visible to
## the bag's audit hook. Returns "" or the error message (with push_error).
func set_property(path: String, value) -> String:
	_last_error = _set_property(path, value)
	return _last_error


func _set_property(given: String, value) -> String:
	var path := Properties.property_path(given)
	if _closed:
		var closed_msg := _closed_message()
		_refuse("set_property", closed_msg)
		return closed_msg
	var parts := path.split(".")
	if parts.size() == 2 and _engine.is_host_scope(parts[0]):
		var unfit_host := Properties.host_write_refusal(_engine, path, value)
		if unfit_host != "":
			_refuse("set_property", unfit_host)
			return unfit_host
		if not _engine.host_can_set(parts[0]):
			var msg := "@%s is read-only here: the host bound no write" % parts[0]
			_refuse("set_property", msg)
			return msg
		return _engine.host_set(parts[0], parts[1], value, true)
	if parts.size() == 2 and parts[0] != "story" and _engine._registry.has(parts[0]):
		return _engine._registry.set_value(parts[0], parts[1], value, {"host": true})
	var kind := ""
	var owner_id = null
	var name := ""
	if parts.size() == 2 and parts[0] == "story":
		kind = "story"
		name = parts[1]
	elif parts.size() == 3 and Properties.OWNED_KINDS.has(parts[0]):
		kind = parts[0]
		name = parts[2]
		var owner := _resolve_owner(kind, parts[1], name)
		if owner.has("error"):
			var refused := str(owner["error"])
			_refuse("set_property", refused)
			return refused
		owner_id = owner["id"]
	else:
		var bad := 'bad property path "%s"' % path
		_refuse("set_property", bad)
		return bad
	# What the game hands in must fit what the content declared, checked once the
	# address resolves.
	var unfit := Properties.host_write_refusal(_engine, path, value)
	if unfit != "":
		_refuse("set_property", unfit)
		return unfit
	var own = _stores["story"] if kind == "story" else _stores[kind].get(owner_id)
	var shared = _engine._shared["story"] if kind == "story" else _engine._shared[kind].get(owner_id)
	if own == null and shared == null:
		var missing := 'no %s store "%s"' % [kind, str(owner_id)]
		_refuse("set_property", missing)
		return missing
	var bag = null
	if own != null and (own as StoryletPropertyBag).get_value(name) != null:
		bag = own
	elif shared != null and (shared as StoryletPropertyBag).get_value(name) != null:
		bag = shared
	if bag == null:
		var none := 'no property at "%s"' % path
		_refuse("set_property", none)
		return none
	# A HOST write: silent under the firing rule, visible to the audit hook, and
	# flagged host so a `writable: false` does not refuse the game its own value.
	var change: Dictionary = (bag as StoryletPropertyBag).set_value(name, value, {"silent": true, "reason": "host setProperty", "host": true})
	if change.has("error"):
		return change["error"]
	return ""


# A property address's owner segment, resolved to the internal id the bags are keyed by: {"id", "legacy"}, or
# {"error": message} (addresses.gd). The old form, an internal id where a gameId belongs, still resolves for
# this release and says so on the trace, so a host can find its old addresses before a later release refuses
# them.
func _resolve_owner(kind: String, segment: String, name: String) -> Dictionary:
	var owner := Addresses.owner_or_error(_engine, kind, segment, name)
	if owner.has("error"):
		return owner
	if owner["legacy"] and _tracing():
		_emit({"type": "diagnostic", "where": "property address",
			"message": Addresses.legacy_address_message(_engine, kind, segment, name)})
	return owner


# _bind_state_groups and _fill_hole_from_property read world/story through
# this (a diagnostic path, so it must not push_error on a missing name).
func _resolve_path(path: String) -> Dictionary:
	var parts := path.split(".")
	if parts.size() == 2 and parts[0] != "story":
		# A host scope (@world), or a scope the game registered itself.
		var wv = _engine.host_get(parts[0], parts[1])
		if wv == null:
			return {"error": 'no property at "%s"' % path}
		return {"value": wv}
	if parts.size() == 2 and parts[0] == "story":
		var sv = _read_story(parts[1])
		if sv == null:
			return {"error": 'no property at "%s"' % path}
		return {"value": sv}
	return {"error": 'bad property path "%s"' % path}


# --- persistence -------------------------------------------------------------------

## This flow's DURABLE HALF, the player's pocket: every per-flow
## `durable` property's value by its address, and every per-flow durable
## one-shot this flow has spent, by card gameId. A later run opens the player's
## flow with it, open_flow(id, {"durable": pocket}); the shared half is
## engine.save_durable(), and the shape is the same. A copy. Refused on a closed
## flow, as every verb is: {} with push_error.
func save_durable() -> Dictionary:
	_last_error = ""
	if _closed:
		_refuse("save_durable", _closed_message())
		return {}
	var never := float(StoryletBundle.MAX_SAFE_INTEGER)
	var spent: Array = []
	for entry in _engine._durable["flow_cards"]:
		var card_id: String = entry["card"]["id"]
		if _cooldowns.has(card_id) and float(_cooldowns[card_id]) == never:
			spent.append(StoryletBundle.effective_game_id(entry["card"]))
	spent.sort()
	return {
		"schema": StoryletBundle.DURABLE_SCHEMA,
		"content": (_engine._bundle["content"] as Dictionary).duplicate(true),
		"values": Durable.durable_values(_stores, _engine._durable["flow"]),
		"spent": spent,
	}


## @internal - write a planned pocket into this freshly opened flow (open_flow's
## "durable", which has already checked and planned it). Its bags hold their
## defaults, so only what the plan carries is written.
func write_durable(plan: Dictionary) -> void:
	for address in plan["values"]:
		var planned: Dictionary = plan["values"][address]
		var prop: Dictionary = planned["prop"]
		Durable.put_durable(Durable.durable_bag(_stores, prop), str(prop["decl"]["name"]), planned["value"])
	for card_id in plan["cards"]:
		_cooldowns[card_id] = float(StoryletBundle.MAX_SAFE_INTEGER)


## @internal - this flow's blob, deep-copied: inside the engine's envelope
## without its properties (the registry has them), or parked whole by
## save_flow, properties included. Engine-side plumbing; a host parks a flow
## with engine.save_flow. Keyed by gameId (save_state.gd): the turns by box,
## the cooldowns by card, the board by hand with its cards, in the order the
## flow holds them. Each map in JS object order, as the JS runtime builds it, so
## the bytes match.
func snapshot(with_props: bool) -> Dictionary:
	var out := {}
	if with_props:
		out["props"] = Properties.partition_values(_stores)
	var turns := {}
	for box_id in _turn_counts:
		turns[SaveState.box_key(_engine, str(box_id))] = _turn_counts[box_id]
	var cooldowns := {}
	for card_id in _cooldowns:
		cooldowns[SaveState.card_key(_engine, str(card_id))] = _cooldowns[card_id]
	var board := {}
	for hand_id in _board_contents:
		var cards: Array = []
		for card_id in _board_contents[hand_id]:
			cards.append(SaveState.card_key(_engine, str(card_id)))
		board[SaveState.hand_key(_engine, str(hand_id))] = cards
	out.merge({
		"turns": Keys.js_ordered(turns),
		"prng": _prng.state(),
		"cooldowns": Keys.js_ordered(cooldowns),
		"board": Keys.js_ordered(board),
		"playLog": _play_log.duplicate(true),
	})
	return out


## @internal - restore a freshly opened flow from its blob (load_game, and
## open_flow's "restore", both of which clean the blob first). Orphaned keys
## (deleted entities) drop; new declarations keep defaults. A blob without
## "props" (a version 2 envelope's) leaves the values the bags claimed from the
## registry alone. Engine-side plumbing that skips the checks a restore through
## open_flow makes, which is why a host resumes a flow through open_flow and
## never through this.
func restore(saved: Dictionary) -> void:
	if saved.has("props"):
		Properties.load_partition(_stores, saved["props"])
	_turn_counts = {}
	for b in _engine._bundle["boxes"]:
		_turn_counts[b["id"]] = 0.0
	for box_id in saved.get("turns", {}):
		if _turn_counts.has(box_id):
			_turn_counts[box_id] = float(saved["turns"][box_id])
	_prng = StoryletMulberry32.new(int(saved.get("prng", 0)))
	_cooldowns = {}
	for card_id in saved.get("cooldowns", {}):
		_cooldowns[card_id] = float(saved["cooldowns"][card_id])
	_play_log = []
	for record in saved.get("playLog", []):
		_play_log.append({"card": str(record["card"]), "outcome": str(record.get("outcome", "")), "turn": float(record["turn"])})
	_history.rebuild(_play_log)
	_board_contents = {}
	for hand_id in saved.get("board", {}):
		if not _engine._hands_by_id.has(hand_id):
			continue
		var kept_cards: Array = []
		for cid in saved["board"][hand_id]:
			if _engine._cards_by_id.has(cid):
				kept_cards.append(cid)
		_board_contents[hand_id] = kept_cards
	for hand_id in _engine._hands_by_id:
		if not _board_contents.has(hand_id):
			_board_contents[hand_id] = []
