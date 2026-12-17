@tool   # editor-reachable: the bundle inspector plugin resolves bundles in the
        # editor, where a non-tool script loads as a placeholder
# StoryletEngine: the world and flow manager. It owns the compiled bundle and every lookup built from it, the
# shared half of every property, the host scopes, and the set of named flows. All play happens on a
# StoryletFlow; the engine opens and closes flows, holds what flows share (spent one-shots and the run's log),
# saves and loads the game, and swaps in an edited bundle. docs/architecture.md describes how the pieces fit
# together; this port follows the JavaScript runtime's files, one script each, with the same names in
# snake_case. The engine is also what JS calls Internals: every flow it opens reads its lookups and shared
# bags through it.
#
# Refusals: GDScript can't usefully throw, so every refusal is push_error'd AND handed to the game in a form it
# can read, as Patterplay's are. A SETTER, a verb with nothing else to return (set_property, play, discard,
# advance_turns), returns the refusal: the message, "" on success. A verb that already returns something
# (deal, deal_many, peek, outcomes, board, open_flow, load_game, preview_load, ...) returns its empty shape and
# keeps the message for last_error(), on the engine for engine verbs and on the flow for flow verbs. Every
# refusing verb, setters included, sets last_error() when it refuses and clears it ("") when it succeeds, so
# last_error() always answers for the last such call. StoryletSave's load verbs report on the engine they load
# into. create() has no engine to hold one: it returns null.
class_name StoryletEngine
extends RefCounted

const Addresses := preload("res://addons/storyletengine/runtime/addresses.gd")
const BundleIndex := preload("res://addons/storyletengine/runtime/bundle_index.gd")
const Durable := preload("res://addons/storyletengine/runtime/durable.gd")
const Inputs := preload("res://addons/storyletengine/runtime/inputs.gd")
const Keys := preload("res://addons/storyletengine/runtime/keys.gd")
const LoadReport := preload("res://addons/storyletengine/runtime/load_report.gd")
const PlayHistory := preload("res://addons/storyletengine/runtime/play_history.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")
const SaveState := preload("res://addons/storyletengine/runtime/save_state.gd")
const Scopes := preload("res://addons/storyletengine/runtime/scopes.gd")

## The owner label on everything this engine registers: named in a clash error and carried on the registry's
## examiner rows.
const OWNER := Keys.OWNER
## The four instance kinds, in the order their bags register.
const OWNED_KINDS := Properties.OWNED_KINDS
## open_flow's options. "restore" takes a save_flow blob and opens the flow AS IT WAS; "durable" takes a flow's
## durable half (its pocket, from flow.save_durable()) and opens a fresh flow with it written in;
## "on_restore_report" is a Callable(report: Dictionary) handed what either did (for a restore, the same report
## preview_flow_restore returns), and the only way out for it, since open_flow returns the handle.
const OPEN_FLOW_OPTION_KEYS := ["seed", "restore", "durable", "on_restore_report"]
## A UNIT SEPARATOR, which can't occur in an id, a gameId or a property name: the memo keys' separator.
const REPORT_SEP := "\u001f"

var _bundle: Dictionary
var _seed: int
var _dialect: Dictionary
## The retained log cap each flow inherits; -1 when logging is off.
var _log_cap: int = -1

# The lookups, built once from the bundle (bundle_index.gd) and read by every flow.
var _cards_by_id: Dictionary = {}
## Does ANY deck or card in the bundle opt into shared scarcity? False for most projects, and when it is, the
## two claim-ledger walks in dealing are skipped entirely: a bundle that doesn't use a feature mustn't pay for
## it.
var _has_shared: bool = false
var _cards_by_game_id: Dictionary = {}
var _boxes_by_id: Dictionary = {}
var _boxes_by_game_id: Dictionary = {}
var _hands_by_id: Dictionary = {}       # id -> {"hand", "box"}
var _hands_by_game_id: Dictionary = {}
var _templates_by_id: Dictionary = {}
## id -> {"group", "box"}; "box" is absent for the project map's group, which belongs to no box.
var _groups_by_id: Dictionary = {}
var _required_groups: Dictionary = {}   # id -> true

# The owner segment of a property address, both ways round (addresses.gd): internal id -> the segment an
# address prints, the segment an address accepts -> internal id, the short value forms that are ambiguous
# (-> their qualified candidates), and the box-qualified forms of the project map's zones (-> the zone).
var _owner_game_ids: Dictionary = {"box": {}, "deck": {}, "hand": {}, "value": {}}
var _owner_ids: Dictionary = {"box": {}, "deck": {}, "hand": {}, "value": {}}
var _owner_repeated: Dictionary = {"box": {}, "deck": {}, "hand": {}, "value": {}}
var _owner_zone_qualified: Dictionary = {"box": {}, "deck": {}, "hand": {}, "value": {}}

# Quality ladders, by declaration, so the sharing flag doesn't touch them.
## Each host scope's ladders, by token, then name.
var _host_ladders: Dictionary = {}
var _story_ladders: Dictionary = {}
var _box_ladders: Dictionary = {}
var _deck_ladders: Dictionary = {}
var _value_ladders: Dictionary = {}
var _hand_ladders: Dictionary = {}
var _has_qualities := false

## The per-flow side of every declaration list: each open_flow builds its bags from it.
## {"story": Array, "box"/"deck"/"hand"/"value": {id: Array}}
var _flow_decls: Dictionary = {}
## The shared side, the same way. The shared bags are built from it, and a load report asks it what the
## shared side declares without building a bag, which is what makes preview_load pure.
var _shared_decls: Dictionary = {}
## The durable declarations and durable cards on each side (durable.gd): what save_durable carries and a
## durable load may write. "shared" / "flow" hold durable props, "shared_cards" / "flow_cards" card entries.
var _durable: Dictionary = {"shared": [], "flow": [], "shared_cards": [], "flow_cards": []}
## The shared bags: {"story": bag, "box"/"deck"/"hand"/"value": {id: bag}}, registered for the engine's life.
## Reseeded in place by reset and by a load that carries values, so the registry never sees them come and go.
var _shared: Dictionary = {}
## The game's one registry (or the engine's own, when it's standalone). Held untyped: a combined game may pass
## the registry another addon's shim built (Patterplay's, say), which is the same shared source under another
## name.
var _registry = null
## True when the engine made the registry: save_game() then carries its values.
var _owns_registry := false
## Every host scope the bundle declares (@world, @player, ...), by token, in bundle order (scopes.gd).
var _host_scopes: Dictionary = {}
## Set-up problems found while building, [node, message] each, reported as the constructor ends.
var _setup: Array = []
## Why construction was refused ("" when it wasn't): a bundle this engine can't read, or a registration the
## registry turned down. create() returns null when it's set.
var _init_error := ""
## Why the last refusing verb on this engine was refused, or "" when it wasn't: see last_error().
var _last_error := ""
var _on_replaced_flow = null
## The game's "on_error" Callable(error: Dictionary), told of every condition a flow couldn't evaluate and
## counted as false; null for the default warning.
var _on_error = null
## The game's "on_refit" Callable(misfits: Array), told what the registry's refitting loads put back for this
## engine; null for the default push_warning.
var _on_refit = null
## Every OTHER scope in the registry as an eval context sees it (instance keys left out), rebuilt only when the
## registry's revision moves.
var _view_revision := -1
var _view_cache: Dictionary = {"scopes": {}, "qualities": null}

var _flows: Dictionary = {}             # id -> StoryletFlow, open order
var _engine_trace_handlers: Array[Callable] = []
## The options this engine was built with: hot_swap builds its replacement from them.
var _creation_options: Dictionary = {}
## How to register each shared scope again, in registration order, so a failed hot_swap puts this engine back
## exactly as it was (scopes.gd).
var _shared_mounts: Array = []
## Other engines' game-wide scopes the content names (the bundle's externalScopes): every one must be
## registered for a flow to open.
var _external_scopes: Array = []
## group_in_box and tag_key_in, memoised: both answer from the bundle alone.
var _group_memo: Dictionary = {}
var _tag_key_memo: Dictionary = {}
## The shared one-shots that have been played, by card id (a Dictionary used as a set): out of the world for
## every flow. The claims ledger is worked out from the live boards and needs no storage; this is kept, and
## rides the save's shared half.
var _spent: Dictionary = {}
## Every flow's events in one ordered stream, each tagged with its flow (opt in with the "log" option, capped
## the same way as a flow's). A flow's own log can't show what another flow did to shared state, so a run is
## read here.
var _engine_log: Array = []
var _engine_seq: int = 0


## new StoryletEngine(bundle, opts). Options: {"seed": int (default 0; each flow's PRNG default), "log": bool |
## {"cap": int} (per-flow retained logs), "host_scopes": {token: {"get": Callable, "set": Callable?}} (the
## game's own scopes it binds, such as {"world": {...}} for `@world.*`, never saved), "registry":
## StoryletScopeRegistry (the game's one registry), "on_error": Callable(error: Dictionary) (told of every
## condition a deal couldn't evaluate and counted as false, whether or not anything is tracing: {"flow",
## "kind": "condition", "node", "source" (when the bundle carries it), "message"}, Patterplay's on_error shape;
## and of each set-up problem as the engine is built, {"flow": "", "kind": "setup", "node", "message"};
## default, a push_warning), "on_refit": Callable(misfits: Array) (told what the registry's refitting loads put
## back for this engine, each {"scope", "name", "value"} with what the save held; see report_refits; default, a
## push_warning per value)}. An option this engine doesn't take (the retired "world" among them) is reported as
## set-up and ignored; a known option of the wrong shape is an error: returns null with push_error.
##
## "host_scopes" binds the scopes the bundle declares, by token: for each, a resolver over values the game owns
## and the story reads (and, where "set" is offered, writes). A declared scope left unbound is self-backed from
## its defaults, as a property the registry stores and saves. Tokens are case-sensitive: a token the bundle
## doesn't declare is reported (setup), naming the declared spelling when only the case differs. Patterplay's
## option, name for name.
##
## "registry" is the game's ONE registry, holding every engine's properties except those the game keeps itself,
## saved once. Given one, the engine registers its own scopes in it (@story under `story`, every other bag
## under a key starting `storylets/`, and each scope "host_scopes" binds), reads every other scope from it, and
## save_game() leaves the property values to the game. The host scopes the bundle declares are then the game's
## to register: owned if the registry should store them, foreign if the game keeps them. Omit it and the engine
## makes its own registry and acts as its own game: it self-backs every host scope the bundle declares, and
## save_game() carries the registry's values too. Any copy of the shared registry will do, so a game combining
## this addon with Patterplay passes both engines the same one.
##
## A token another engine already holds in that registry refuses the engine: null with push_error naming the
## holder, and the registry left as it was. So does a bundle this engine can't read faithfully: a schema tag it
## doesn't know, or a project map whose rules the bundle breaks (inputs.gd).
static func create(bundle, opts: Dictionary = {}) -> StoryletEngine:
	var bad := Inputs.options_error(opts)
	if bad != "":
		push_error("StoryletEngine.create: " + bad)
		return null
	var engine := StoryletEngine.new(bundle, opts)
	if engine._init_error != "":
		push_error("StoryletEngine.create: " + engine._init_error)
		return null
	return engine


## Why the last refusing engine verb was refused (also push_error'd), or "" when it succeeded: open_flow,
## get_property, set_property, hot_swap, save_flow, load_durable, preview_load, load_game, and StoryletSave's
## load_state and deserialize_state on this engine. Set on a refusal and cleared by the next of those calls that
## succeeds (the convention at the head of this file).
func last_error() -> String:
	return _last_error


## @internal - refuse the verb under way: push_error the message as `where` names it and keep it for
## last_error(). Returns the message, for a setter.
func _refuse(where: String, message: String) -> String:
	_last_error = message
	push_error("%s: %s" % [where, message])
	return message


## Freed: every flow still open closes, so a handle a host kept refuses (naming the cause) instead of reaching
## for an engine that's gone. A flow holds its engine weakly (see StoryletFlow), which is what lets this run at
## all: held strongly both ways, neither would ever be freed.
func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE:
		for flow in _flows.values():
			(flow as StoryletFlow).engine_freed()


func _init(bundle, opts: Dictionary = {}) -> void:
	# A copy: the host's own Dictionary stays the host's, and an edit to it after create() mustn't change what
	# a later hot_swap rebuilds with.
	_creation_options = opts.duplicate()
	# Untyped, so that a null or a bundle read as text reaches the refusal below rather than a type error at
	# the call.
	_bundle = bundle if bundle is Dictionary else {}
	# First, before anything is indexed or registered, so a refusal leaves the game's registry untouched.
	_init_error = Inputs.unreadable_bundle_error(bundle)
	if _init_error != "":
		return
	_setup = Inputs.option_setup(opts)
	_make_internals(opts)
	BundleIndex.index_bundle(self)
	BundleIndex.build_ladders(self)
	_flow_decls = Properties.build_decl_set(self, false)
	_shared_decls = Properties.build_decl_set(self, true)
	_durable["shared"] = Durable.durable_props(self, _shared_decls)
	_durable["flow"] = Durable.durable_props(self, _flow_decls)
	_shared = Properties.build_partition(self, _shared_decls)
	var bound = opts.get("host_scopes")
	_init_error = Scopes.mount_shared_scopes(self, bound if bound is Dictionary else {})
	if _init_error == "":
		# The shared bags claimed values the game may have loaded first.
		report_refits()
		# Last, so the game's handler and the log hear from an engine that's ready to be asked. A refused engine
		# reports nothing: create() hands back null, naming the refusal.
		for s in _setup:
			_report_setup(s[0], s[1])
	_setup = []


## What the options decide, before anything is indexed: the registry, the seed, the log's cap, and the seams
## that report to the game. JS gathers these into its Internals; here the engine is that object.
func _make_internals(opts: Dictionary) -> void:
	_external_scopes = StoryletBundle.external_scopes(_bundle)
	# Reduced as JS's toUint32 reduces it: int() would clamp a seed of 2^63 or more first.
	_seed = StoryletMulberry32.to_uint32(float(opts.get("seed", 0)))
	var log_opt = opts.get("log", false)
	if log_opt is Dictionary:
		_log_cap = int(log_opt.get("cap", 1000))
	elif log_opt is bool and log_opt:
		_log_cap = 1000
	_dialect = StoryletDialect.dialect()
	_owns_registry = not opts.has("registry") or opts["registry"] == null
	_registry = StoryletScopeRegistry.new() if _owns_registry else opts["registry"]
	# A Callable(id: String, dealt: int) fired when open_flow REPLACES a flow that still had cards dealt, so a
	# host that calls open_flow straight after load_game and throws the restored hand away can see it
	# (get_flow is the call). Behaviour is unchanged, and it costs nothing when unset. JS's onReplacedFlow.
	_on_replaced_flow = opts.get("on_replaced_flow")
	# The game's on_error (see create); null leaves the default push_warning.
	_on_error = opts.get("on_error")
	# The game's on_refit (see create); null leaves the default push_warning.
	_on_refit = opts.get("on_refit")


## Report a set-up problem (a "setup" error, which belongs to no flow): to the game's on_error, and to the
## log.
func _report_setup(node: String, message: String) -> void:
	var err := {"flow": "", "kind": "setup", "node": node, "message": message}
	if _on_error is Callable and (_on_error as Callable).is_valid():
		(_on_error as Callable).call(err)
	else:
		push_warning("Storylet Engine: " + message)
	if _log_cap >= 0 or engine_tracing():
		emit_engine("", {"type": "diagnostic", "where": "setup", "message": message})


## @internal - say what the registry's refitting loads have put back for this engine since it last said (the
## "on_refit" option): a saved value that no longer fits its declaration (a stage, an enum value or a flag
## deleted since the save, or a value of another type) went back to its default. A game that loads its own
## registry passes {"refit": true} and hears its Storylets share here as the engine's bags claim it: at
## construction, as a flow opens, and as a save loads. Only this engine's keys ("story", "storylets/...", the
## host scopes it self-backs): the other engines on the registry take theirs. Unset, a push_warning per value,
## so a drifted save is never silent. JS's onRefit, Patterplay's on_refit.
func report_refits() -> void:
	# A game's registry from an older copy of the kernel has no refit to report.
	if _registry == null or not _registry.has_method("take_misfits"):
		return
	var misfits: Array = _registry.take_misfits(func(scope: String) -> bool:
		return scope == "story" or scope.begins_with("storylets/") \
			or (_host_scopes.has(scope) and bool(_host_scopes[scope]["self_backed"])))
	if misfits.is_empty():
		return
	if _on_refit is Callable and (_on_refit as Callable).is_valid():
		(_on_refit as Callable).call(misfits)
		return
	for m in misfits:
		push_warning("Storylet Engine: the save's %s.%s was %s, which no longer fits its declaration; it is back at its default"
			% [m["scope"], m["name"], JSON.stringify(m["value"])])


## Every shared bag back to its declared defaults, in place (the registry keeps them registered), the
## self-backed host scopes included.
func _reseed_shared() -> void:
	(_shared["story"] as StoryletPropertyBag).reseed(_shared_decls["story"])
	for kind in OWNED_KINDS:
		for id in _shared[kind]:
			(_shared[kind][id] as StoryletPropertyBag).reseed(_shared_decls[kind].get(id, []))
	for token in _host_scopes:
		if _host_scopes[token]["self_backed"]:
			_registry.reseed_owned(token, Scopes.self_backed_decls(_host_scopes[token]["spec"]))


## The registry this engine's bags live in: the game's, the very object create's "registry" option passed in,
## or the one the engine made because it was given none. The same object for the engine's life. Untyped, as the
## option is: a combined game's registry may be another addon's shim. A hot_swap replacement built on the
## game's registry answers that same registry; a standalone engine's replacement makes its own.
func registry():
	return _registry


## @internal - every OTHER scope in the registry, as an eval context sees it: {"scopes": token -> Dictionary |
## Callable, "qualities": Callable | null}. Instance keys (`storylets/deck/x`, another engine's) are no
## expression token, so they're left out. Rebuilt only when the registry's set of scopes moves: the values a
## context reads stay live.
func registry_view() -> Dictionary:
	var rev: int = _registry.revision
	if rev != _view_revision:
		var ctx: Dictionary = _registry.to_eval_context()
		var scopes := {}
		var all: Dictionary = ctx.get("scopes", {})
		for k in all:
			if not str(k).contains("/"):
				scopes[k] = all[k]
		_view_cache = {"scopes": scopes, "qualities": ctx.get("qualities")}
		_view_revision = rev
	return _view_cache


## @internal - a tag group by gameId or id, among the groups a box can name, or null. Group names belong to
## their box, so two boxes may name a group the same way and a name only ever resolves inside the box being
## asked. A box on the project map sees one namespace, its own groups then the map's group; a box not on the
## map doesn't see the map's name at all. A bundle that loads never has the two share a name, so "own groups
## first" only fixes the order.
##
## Memoised, because the answer depends on the bundle alone and the history functions ask it once per candidate
## card per ask.
func group_in_box(box: Dictionary, reference: String) -> Variant:
	var key := "%s%s%s" % [box["id"], REPORT_SEP, reference]
	if _group_memo.has(key):
		return _group_memo[key]
	var found = null
	var groups := StoryletBundle.groups_of_box(_bundle, box)
	for group in groups:
		if StoryletBundle.effective_game_id(group) == reference:
			found = group
			break
	if found == null:
		for group in groups:
			if group["id"] == reference:
				found = group
				break
	_group_memo[key] = found
	return found


## @internal - a group name and tag name resolved in one box, as a flow's play-history key (play_history.gd),
## with that box in it: a zone's plays in another box aren't this box's history. Null when either is unknown
## here, which reads as "never". Memoised like group_in_box, for the same reason.
func tag_key_in(box: Dictionary, group: String, tag: String) -> Variant:
	var memo_key := "%s%s%s%s%s" % [box["id"], REPORT_SEP, group, REPORT_SEP, tag]
	if _tag_key_memo.has(memo_key):
		return _tag_key_memo[memo_key]
	var key = null
	var found = group_in_box(box, group)
	if found != null:
		for v in found["tags"]:
			if v.get("gameId") == tag:
				key = PlayHistory.tag_key(box["id"], found["id"], v["id"])
				break
	_tag_key_memo[memo_key] = key
	return key


# --- the host scopes (@world, @player, ...) -------------------------------------

## Is `token` a host scope the bundle declares (case-sensitive)?
func is_host_scope(token: String) -> bool:
	return _host_scopes.has(token)


## A host scope's value, read through the registry by name (the scope's own normalisation), so a scope the game
## registered folded to lower case still answers the names as authored. null when nothing answers: no such
## property, or a game that passed its registry and hasn't registered the scope.
func host_get(token: String, name: String) -> Variant:
	return _registry.get_value(token, name)


## host_get with the name first, for an eval context's bound reader (`host_read.bind(token)`).
func host_read(name: String, token: String) -> Variant:
	return _registry.get_value(token, name)


## A host scope's WRITE seam. `host` says the caller is the GAME's own surface (set_property and the tooling
## built on it), which the shared kernel lets past a `writable: false`: that flag is the story's promise, not
## the game's. The story's refusal is host_read_only, asked before this seam is reached. A BOUND resolver is
## opaque (it takes a name and a value and keeps whatever rule the game has), so every write to it passes host,
## and the story's flag is kept by host_read_only alone. Call host_can_set() first: this writes nothing without
## a setter. Returns "" or the registry's refusal (a game that passed its registry and never registered the
## scope, say).
func host_set(token: String, name: String, value, host: bool = false) -> String:
	var state = _host_scopes.get(token)
	if state != null and state["bound"] != null:
		if not state["can_set"]:
			return "@%s is read-only here: the host bound no write" % token
		return _registry.set_value(token, name, value, {"host": true})
	return _registry.set_value(token, name, value, {"host": true} if host else {})


## Whether a host scope can be written at all (a game may bind a resolver with no "set").
func host_can_set(token: String) -> bool:
	var state = _host_scopes.get(token)
	return state == null or bool(state["can_set"])


## The story's promise about a host scope's value: its own `writable: false`, or its scope's. Read by a flow
## before it writes; the host's own set_property never asks.
func host_read_only(token: String, name: String) -> bool:
	var state = _host_scopes.get(token)
	if state == null:
		return false
	return Scopes.host_read_only(state["spec"], name)


# --- flows: the same surface as Patterplay's --------------------------------------

## Open (or REPLACE) the named flow. Opening a name that's open closes the old flow first, so re-opening a name
## resets that name's whole per-flow state; shared state is untouched. There's no default flow: "main" is a
## convention, not an engine rule. Options: {"seed": int} overrides the engine's default for this flow's PRNG.
## Content that names another engine's scope nothing on this registry registered is refused: null with
## push_error, and nothing is touched.
##
## {"durable": pocket} opens the flow with its pocket in, a durable half from flow.save_durable(): the flow
## starts as any new flow does, on its own seed and clocks, with the pocket's values laid over its defaults and
## its durable spends spent. What no longer fits this build is reported through "on_restore_report", as
## load_durable reports the engine's half. Refused, before anything changes, with "restore" beside it (a restore
## already carries the flow's durable values, so a pocket would be a second answer for the same property), and
## for another project's pocket or an unknown schema.
func open_flow(id: String, opts: Dictionary = {}) -> StoryletFlow:
	_last_error = ""
	for key in opts:
		if not OPEN_FLOW_OPTION_KEYS.has(key):
			_refuse("StoryletEngine.open_flow", 'unknown option "%s" (valid: %s)' % [key, ", ".join(OPEN_FLOW_OPTION_KEYS)])
			return null
	return _open(id, opts, false)


## open_flow, and a load's rebuild. `claim` says the new flow's bags take the values the registry holds for
## them (a load); a fresh open is a reset of that name, so anything waiting for it is discarded first.
func _open(id: String, opts: Dictionary, claim: bool) -> StoryletFlow:
	if opts.has("durable") and opts.has("restore"):
		_refuse("StoryletEngine.open_flow", 'openFlow "%s": restore and durable cannot be given together; a restore already carries the flow\'s durable state' % id)
		return null
	# A pocket is checked and planned before the name is touched, so a refusal leaves the flow already open as
	# it was.
	var pocket = null
	if opts.has("durable"):
		pocket = _plan_pocket(id, opts["durable"])
		if pocket.has("error"):
			_refuse("StoryletEngine.open_flow", pocket["error"])
			return null
	var unregistered := _external_scope_refusal()
	if unregistered != "":
		_refuse("StoryletEngine.open_flow", unregistered)
		return null
	# The world's claims WITHOUT this name, taken before the replace: a resume competes with the other flows,
	# never with the flow it's replacing.
	var other_claims = shared_claims(id) if opts.has("restore") else null
	_retire(id)
	if not claim:
		_registry.discard_parked(Keys.flow_prefix(id))
	var flow := StoryletFlow.new(self, id, StoryletMulberry32.to_uint32(float(opts.get("seed", _seed))))
	_flows[id] = flow
	if opts.has("restore"):
		var draft := LoadReport.empty_draft()
		flow.restore(SaveState.plan_flow_restore(self, id, opts["restore"], other_claims, draft))
		var on_report = opts.get("on_restore_report")
		if on_report is Callable and (on_report as Callable).is_valid():
			(on_report as Callable).call(LoadReport.finish_report(_bundle["content"], _bundle["content"], [id], draft))
	if pocket != null:
		flow.write_durable(pocket["plan"])
		var on_durable_report = opts.get("on_restore_report")
		if on_durable_report is Callable and (on_durable_report as Callable).is_valid():
			(on_durable_report as Callable).call(LoadReport.finish_report(_bundle["content"], pocket["content"], [id], pocket["draft"]))
	return flow


## A pocket checked and planned for the flow `id` will open as: {"plan", "draft", "content"}, or {"error"}.
func _plan_pocket(id: String, save) -> Dictionary:
	var refused := Durable.durable_refusal(self, save)
	if refused != "":
		return {"error": refused}
	var draft := LoadReport.empty_draft()
	return {
		"plan": Durable.plan_durable(self, _durable["flow"], _durable["flow_cards"], save, id, draft),
		"draft": draft,
		"content": save["content"],
	}


## Close the open flow of this name, if there is one, keeping its place in the order. flows() lists, and
## save_game writes, flows in that order, and every runtime keeps a replaced name where it was, so the same run
## saves the same bytes everywhere.
func _retire(id: String) -> void:
	var old = _flows.get(id)
	if old == null:
		return
	# Said BEFORE the old flow goes inert, while its board can still be read.
	var dealt := (old as StoryletFlow).held_card_ids().size()
	if dealt > 0 and _on_replaced_flow is Callable and (_on_replaced_flow as Callable).is_valid():
		(_on_replaced_flow as Callable).call(id, dealt)
	(old as StoryletFlow).mark_closed()


func get_flow(id: String) -> Variant:
	return _flows.get(id)


## Every live flow, open order.
func flows() -> Array:
	return _flows.values()


## Close the named flow: its handle goes INERT, and every verb on it refuses, so a dropped but still held
## handle can never write shared state. An unknown id is quietly ignored, like closing a closed door.
func close_flow(id: String) -> void:
	var flow = _flows.get(id)
	if flow == null:
		return
	_flows.erase(id)
	(flow as StoryletFlow).mark_closed()


## @internal - StoryletFlow.close() comes here, so both ways of closing agree.
func drop_flow(id: String, flow: StoryletFlow) -> void:
	if _flows.get(id) == flow:
		_flows.erase(id)


## Close every flow and reseed the shared state to its defaults (the self-backed host scopes included; a bound
## one is the game's and isn't touched). Each flow's bags leave the registry, and values loaded for bags nobody
## has claimed yet are dropped if they're this engine's: they're the old run's too, and a flow opened after the
## reset mustn't pick them up. Other engines' waiting values stay.
func reset() -> void:
	_drop_run(null)
	_reseed_shared()
	_registry.discard_parked("storylets/")


## End the run: clear the log, close every flow, and forget spent cards. Each flow's bags leave the registry;
## `keep_flows` (a Dictionary used as a set, or null) names the flows whose values are kept there for the flow
## that replaces them (a load into the game's registry). The log isn't saved, so a new run starts it empty.
func _drop_run(keep_flows) -> void:
	_engine_log = []
	for id in _flows:
		var flow := _flows[id] as StoryletFlow
		flow.release_bags(keep_flows != null and (keep_flows as Dictionary).has(id))
		flow.mark_closed()
	_flows = {}
	_spent = {}


# --- what flows share ---------------------------------------------------------------

## @internal - has a shared one-shot left the world? Keyed by internal id; the `taken` verdict on a deal's trace
## is how a host learns it.
func is_taken(card_id: String) -> bool:
	return _spent.has(card_id)


## @internal - take a shared one-shot out of the world, as its play does. Keyed by internal id. A host carries
## spends across a run with save_durable and load_durable, which speak gameIds and check that the card is still
## one that may be carried.
func mark_taken(card_id: String) -> void:
	_spent[card_id] = true


## The spent set as the save names it, by card gameId, sorted so a save is byte-stable for a diff.
func _spent_ids() -> Array:
	var ids: Array = []
	for id in _spent:
		ids.append(SaveState.card_key(self, str(id)))
	ids.sort()
	return ids


## Shared claims across every LIVE flow, card id -> holders. Worked out from the boards, so closing or
## replacing a flow releases what it held. With `except_id`, that name is left out: what the REST of the world
## holds, which is what a resume under that name competes with.
func shared_claims(except_id = null) -> Dictionary:
	var counts := {}
	for flow_id in _flows:
		if except_id != null and str(flow_id) == str(except_id):
			continue
		for card_id in (_flows[flow_id] as StoryletFlow).held_card_ids():
			counts[card_id] = counts.get(card_id, 0) + 1
	return counts


## The run's log, oldest first: Array of the flow's log entry plus "flow".
func log() -> Array:
	_engine_log = _capped(_engine_log, _log_cap)
	return _engine_log


## @internal - append one entry to a capped log; returns the log to keep. Trimmed back to the cap only once it
## reaches TWICE the cap, so a full log costs one slice per `cap` events rather than one per event; what reads a
## log trims it first (_capped), so a reader never sees the slack.
static func _append_capped(entries: Array, entry: Dictionary, cap: int) -> Array:
	entries.append(entry)
	if entries.size() > cap and entries.size() >= cap * 2:
		return entries.slice(entries.size() - cap)
	return entries


## @internal - a log as its reader sees it: the newest `cap` entries. A negative cap is a log that retains
## nothing, so it's never trimmed.
static func _capped(entries: Array, cap: int) -> Array:
	if cap >= 0 and entries.size() > cap:
		return entries.slice(entries.size() - cap)
	return entries


func clear_log() -> void:
	_engine_log = []


## Every flow's trace, one stream: handler.call(flow_id, event). Returns the unsubscribe Callable.
##
## The same Callable subscribed twice is registered once, so one unsubscribe removes it. Delivery is from a
## copy (emit_engine), so a subscribe or unsubscribe during an event takes effect from the next.
func subscribe_trace(handler: Callable) -> Callable:
	if not _engine_trace_handlers.has(handler):
		_engine_trace_handlers.append(handler)
	# A method Callable, not a lambda: a game that keeps it past quit in C# mustn't hold a GDScript lambda
	# (godotengine/godot#122532 aborts the process).
	return _erase_from.bind(_engine_trace_handlers, handler)


static func _erase_from(listeners: Array, fn: Callable) -> void:
	listeners.erase(fn)


func engine_tracing() -> bool:
	return not _engine_trace_handlers.is_empty()


## `turn_stamp` is the box clock the event happened on, where the caller knows it: the same stamp the flow's
## own log carries.
func emit_engine(flow_id: String, event: Dictionary, turn_stamp = null) -> void:
	# Retain first, then notify: the run's log is the record, subscribers are the live view, and a handler that
	# reads log() should see its own event.
	if _log_cap >= 0:
		# Shallow, as the flow's own log copies: the entry gets its own keys, and the event's nested parts (a
		# deal's card list) are shared, never written.
		var entry: Dictionary = event.duplicate()
		entry["flow"] = flow_id
		entry["seq"] = _engine_seq
		if turn_stamp != null:
			entry["turn"] = turn_stamp
		_engine_seq += 1
		_engine_log = _append_capped(_engine_log, entry, _log_cap)
	# Over a COPY, and skipping anything freed. A handler bound to a node that has since been queue_free()d (a
	# scene change, an entity despawn) would otherwise be an "attempt to call function on a previously freed
	# instance" error on every event after; and a handler that unsubscribes from inside its own call would
	# change the array mid-iteration and skip the next handler.
	for handler in _engine_trace_handlers.duplicate():
		if handler.is_valid():
			handler.call(flow_id, event)


# --- shared state -------------------------------------------------------------------

## Read shared state by path: "world.x", "story.gold" (when shared), "box.village.heat" (when shared). The owner
## segment is the owner's gameId; its internal id is accepted for this release with a `diagnostic` naming the
## address to move to. A path that's per flow is refused, naming the fix, since answering with one flow's copy
## would be quietly wrong; Patterplay's engine does the same. Another engine's game-wide scope in the same
## registry reads by its path too ("patter.gold"): every engine reads every scope. Returns the value, or null
## with push_error.
func get_property(path: String) -> Variant:
	_last_error = ""
	path = Properties.property_path(path)
	var r := _resolve_shared(path)
	if r.has("error"):
		_refuse("StoryletEngine.get_property", r["error"])
		return null
	var value
	if r["kind"] == "host":
		value = host_get(r["token"], r["name"])
	elif r["kind"] == "scope":
		value = _registry.get_value(r["token"], r["name"])
	else:
		value = (r["bag"] as StoryletPropertyBag).get_value(r["name"])
	if value == null:
		_refuse("StoryletEngine.get_property", 'no property at "%s"' % path)
		return null
	return value


## Write shared state by path, another engine's game-wide scope included, as the game. A host write is silent
## (no subscriber feedback loop), shows on the bag's audit hook, and isn't refused by `writable: false`, which is
## the story's promise about its own outcomes, not the game's. Returns "" or the error message, and keeps it
## for last_error().
func set_property(path: String, value) -> String:
	_last_error = _set_property(path, value)
	return _last_error


func _set_property(given: String, value) -> String:
	var path := Properties.property_path(given)
	var r := _resolve_shared(path)
	if r.has("error"):
		push_error("StoryletEngine.set_property: " + r["error"])
		return r["error"]
	var unfit := Properties.host_write_refusal(self, path, value)
	if unfit != "":
		push_error("StoryletEngine.set_property: " + unfit)
		return unfit
	if r["kind"] == "host":
		if not host_can_set(r["token"]):
			var msg := "@%s is read-only here: the host bound no write" % r["token"]
			push_error("StoryletEngine.set_property: " + msg)
			return msg
		return host_set(r["token"], r["name"], value, true)
	if r["kind"] == "scope":
		return _registry.set_value(r["token"], r["name"], value, {"host": true})
	var change: Dictionary = (r["bag"] as StoryletPropertyBag).set_value(r["name"], value, {"silent": true, "reason": "host setProperty", "host": true})
	if change.has("error"):
		return change["error"]
	return ""


## A shared path resolved: {"kind": "host" | "scope", "token", "name"}, {"kind": "bag", "bag", "name"}, or
## {"error"}.
func _resolve_shared(path: String) -> Dictionary:
	var parts := path.split(".")
	if parts.size() == 2 and _host_scopes.has(parts[0]):
		return {"kind": "host", "token": parts[0], "name": parts[1]}
	# Another engine's game-wide scope (`patter.gold`): every engine reads every scope.
	if parts.size() == 2 and parts[0] != "story" and _registry.has(parts[0]):
		return {"kind": "scope", "token": parts[0], "name": parts[1]}
	if parts.size() == 2 and parts[0] == "story":
		var name := parts[1]
		if (_shared["story"] as StoryletPropertyBag).get_value(name) != null:
			return {"kind": "bag", "bag": _shared["story"], "name": name}
		for d in _flow_decls["story"]:
			if d["name"] == name:
				return {"error": '"%s" is per-flow state - read it on a Flow, not the Engine' % path}
		return {"error": 'no property at "%s"' % path}
	if parts.size() == 3 and OWNED_KINDS.has(parts[0]):
		var kind := parts[0]
		var segment := parts[1]
		var name := parts[2]
		var owner := Addresses.owner_or_error(self, kind, segment, name)
		if owner.has("error"):
			return owner
		if owner["legacy"]:
			_diagnose(Addresses.legacy_address_message(self, kind, segment, name))
		var id: String = owner["id"]
		var bag = _shared[kind].get(id)
		if bag != null and (bag as StoryletPropertyBag).get_value(name) != null:
			return {"kind": "bag", "bag": bag, "name": name}
		for d in _flow_decls[kind].get(id, []):
			if d["name"] == name:
				return {"error": '"%s" is per-flow state - read it on a Flow, not the Engine' % path}
		if bag == null and not _flow_decls[kind].has(id):
			return {"error": 'no %s store "%s"' % [kind, segment]}
		return {"error": 'no property at "%s"' % path}
	return {"error": 'bad property path "%s"' % path}


## The engine's surface has no flow, so its diagnostic carries the empty flow id, as a load report's shared
## half carries none. It goes to the log and the engine's subscribers, and fires only on a legacy address.
func _diagnose(message: String) -> void:
	emit_engine("", {"type": "diagnostic", "where": "property address", "message": message})


## Content that names another engine's scope (`@patter.visits`) runs only where that engine is on this
## registry: without it every read would answer false and every write fail. So a flow is refused as it opens,
## and a load as it starts, before anything changes; by then a game has built all its engines. The first token
## the registry doesn't have is the refusal, or "" when every one is there. The same message on every runtime.
func _external_scope_refusal() -> String:
	for token in _external_scopes:
		if not _registry.has(token):
			return ("this content names @%s, which no engine on this registry registered: " % token) \
				+ "give every engine the game's one registry"
	return ""


## The shared state as examiner rows: the host scopes (read through their resolvers), then the shared bags.
## Each flow lists its own.
func list_properties() -> Array:
	var out: Array = Scopes.host_rows(self)
	_add_rows(out, _shared["story"])
	for kind in OWNED_KINDS:
		for id in _shared[kind]:
			_add_rows(out, _shared[kind][id])
	return out


## A bag's examiner rows, copied. The bag addresses each row itself (its path_prefix), so there's no mount
## label to add.
static func _add_rows(out: Array, bag: StoryletPropertyBag) -> void:
	for row in bag.rows():
		out.append((row as Dictionary).duplicate())


## The SHARED bags with their address prefixes, for the state logger. The game mounts a host scope's bag
## itself.
func list_bags() -> Array:
	var mounts: Array = [{"prefix": "story", "bag": _shared["story"]}]
	for kind in OWNED_KINDS:
		for id in _shared[kind]:
			mounts.append({"prefix": Addresses.address_of(self, kind, id), "bag": _shared[kind][id]})
	return mounts


# --- saving, loading and live refresh ----------------------------------------------

## Live bundle refresh: rebuild on an edited bundle with the whole run carried over. Returns {"ok": true,
## "engine": the replacement, "report": the load report its load produced}, or {"ok": false, "error": message}
## with push_error.
##
## Standalone, that's a save and a load into a new engine, and this one is left untouched (discard it). With
## the game's registry the two can't both hold the same keys, so this engine is spent afterwards: it carries its
## own values into the snapshot, steps out of the registry, and the replacement loads them the way a standalone
## save loads, so the report covers the properties the edit dropped, defaulted or retyped. Values the game
## loaded that were still waiting for one of this engine's flows carry across as they were, and nothing
## belonging to any other engine is touched. A bundle for another project is refused before anything moves; if
## the rebuild fails for any other reason, this engine takes its registrations back and is left exactly as it
## was.
##
## `opts` override the options this engine was built with (seed, log, host_scopes, on_replaced_flow); the
## registry is always this engine's.
func hot_swap(bundle: Dictionary, opts: Dictionary = {}) -> Dictionary:
	_last_error = ""
	var r := _swap(bundle, opts)
	if not r["ok"]:
		# The project refusal already names itself ("hotSwap: the bundle is for project ...", the text all four
		# runtimes share), so it isn't prefixed twice.
		var message := str(r["error"])
		_last_error = message
		push_error(message if message.begins_with("hotSwap:") else "StoryletEngine.hot_swap: " + message)
	return r


## @internal - hot_swap without the push_error, for StoryletLiveLink, which hands a refusal back to the game and
## never push_errors one.
func _swap(bundle: Dictionary, opts: Dictionary = {}) -> Dictionary:
	var checked := StoryletBundle.load_from_dict(bundle)
	if not checked["ok"]:
		return _swap_refused(str(checked["error"]))
	if _init_error != "":
		return _swap_refused("this engine was refused its registration (%s)" % _init_error)
	if str(bundle["content"]["project"]) != str(_bundle["content"]["project"]):
		# Names the BUNDLE: there's no save in a hot swap, so the load's own "save is for project" wording would
		# point the reader at the wrong thing.
		return _swap_refused('hotSwap: the bundle is for project "%s", this engine runs "%s"' % [str(bundle["content"]["project"]), str(_bundle["content"]["project"])])
	var options := _creation_options.duplicate()
	options.merge(opts, true)
	options.erase("registry")
	var bad := Inputs.options_error(options)
	if bad != "":
		return _swap_refused(bad)
	var snapshot := save_game()
	if _owns_registry:
		# Its own registry: a save and a load into a new engine, and this engine is left untouched.
		var alone := StoryletEngine.new(bundle, options)
		if alone._init_error != "":
			return _swap_refused(alone._init_error)
		var own_report := alone.load_game(snapshot)
		if own_report.is_empty():
			return _swap_refused("the replacement refused this engine's save")
		return {"ok": true, "engine": alone, "report": own_report}
	var reg = _registry
	# This engine's own values, registered or still waiting for a flow.
	var mine := {}
	var saved: Dictionary = reg.save()
	for key in saved:
		if key == "story" or str(key).begins_with("storylets/"):
			mine[key] = saved[key]
	var registered := {}
	for m in _shared_mounts:
		registered[m["key"]] = true
	for flow in _flows.values():
		for key in (flow as StoryletFlow).registered_keys():
			registered[key] = true
	var waiting := {}
	for key in mine:
		if not registered.has(key):
			waiting[key] = mine[key]
	# Step out of the registry. The bags keep their values, so stepping back in is exact.
	for m in _shared_mounts:
		if reg.has(m["key"]):
			reg.remove(m["key"])
	for flow in _flows.values():
		(flow as StoryletFlow).release_bags(false)
	options["registry"] = reg
	var next := StoryletEngine.new(bundle, options)
	var error := next._init_error
	if error == "":
		var carried := snapshot.duplicate()
		carried["registry"] = mine
		var report := next.load_game(carried)
		if not report.is_empty():
			# Values that were waiting for a flow wait on, for the replacement's flow of that name.
			var still := {}
			for key in waiting:
				if not reg.has(key):
					still[key] = waiting[key]
			if not still.is_empty():
				reg.load(still, {"keep_parked": true})
			_drop_run(null)
			return {"ok": true, "engine": next, "report": report}
		error = "the replacement refused this engine's save"
	_take_back(next, mine)
	return _swap_refused(error)


## Put this engine back in the registry after a failed hot swap. The replacement's registrations go; a
## constructor that failed part way parked what it had claimed, so this engine's keys are cleared of anything
## waiting, registered again, and its own values laid back over them (the waiting ones parked again).
func _take_back(failed: StoryletEngine, mine: Dictionary) -> void:
	var reg = _registry
	failed._drop_run(null)
	for m in failed._shared_mounts:
		if reg.has(m["key"]):
			reg.remove(m["key"])
	reg.discard_parked("storylets/")
	for m in _shared_mounts:
		Scopes.register_mount(self, m)
	for flow in _flows.values():
		(flow as StoryletFlow).mount_bags()
	# `story` may have claimed what the failed replacement parked there, so it goes back to its declarations,
	# then this engine's own values over it.
	_reseed_shared()
	reg.load(mine, {"keep_parked": true})


static func _swap_refused(message: String) -> Dictionary:
	return {"ok": false, "error": message}


## The whole engine's NON-property state in one envelope ("storylets/save@3"): the spent cards once, then every
## live flow (board, clocks, cooldowns, PRNG, play log) keyed by its id, and every card, hand and box in it named
## by its gameId. Property values are the registry's: a standalone engine carries them here under "registry",
## self-backed host scopes included; a game that passed a registry saves it once itself, beside each engine's
## envelope.
func save_game() -> Dictionary:
	var out_flows := {}
	for id in Keys.js_key_order(_flows.keys()):
		out_flows[id] = (_flows[id] as StoryletFlow).snapshot(false)
	var out := {
		"schema": StoryletBundle.SAVE_SCHEMA,
		"content": (_bundle["content"] as Dictionary).duplicate(true),
	}
	if _owns_registry:
		out["registry"] = _registry_section()
	out["shared"] = {"spent": _spent_ids()}
	out["flows"] = out_flows
	return out


## The registry's values in the order a load rebuilds them, so a save loaded and saved again is byte for byte
## the same: the engine-wide keys as the constructor registered them, then each flow's keys in the order the
## save lists the flows, then anything else the registry holds (values still waiting for a key). The registry
## itself lists keys in registration order, and a replaced flow registers its keys again at the END, so its
## order can't be used as it is. A load reads keys by their shape, not their order, so this only matters for the
## bytes.
##
## "The order the save lists the flows" is JavaScript object order, which isn't always flows() order: a flow id
## that looks like an integer ("7") comes first in any object, and a load reopens the flows in the order the
## parsed save gives them.
func _registry_section() -> Dictionary:
	var all: Dictionary = _registry.save()
	var out := {}
	var keys: Array = []
	for m in _shared_mounts:
		keys.append(m["key"])
	for id in Keys.js_key_order(_flows.keys()):
		keys.append_array((_flows[id] as StoryletFlow).registered_keys())
	keys.append_array(all.keys())
	for key in keys:
		if all.has(key) and not out.has(key):
			out[key] = all[key]
	return out


## ONE flow's blob, to park a visitor who's walking away: the shape the envelope carries per flow, plus the
## flow's property values ("props"), and the shape open_flow's "restore" takes back. Whole, properties included:
## a parked flow's bags leave the registry when it closes, so its values have to travel with it. Saving the
## whole envelope to park one of four hundred players would be wrong in cost and in meaning. A name that isn't
## open is an error: returns {} with push_error, since a closed flow has nothing left to save.
func save_flow(id: String) -> Dictionary:
	_last_error = ""
	var flow = _flows.get(id)
	if flow == null:
		_refuse("StoryletEngine.save_flow", 'unknown flow "%s"' % id)
		return {}
	return (flow as StoryletFlow).snapshot(true)


## The engine's DURABLE HALF, the installation's memory: every shared `durable` property's value by its address,
## and every shared durable one-shot that's been spent, by card gameId. A new run starts from it with
## load_durable; a flow's own half is flow.save_durable().
##
## {"schema": "storylets/durable@1", "content": the bundle's content block, "values": {address: value}, keys
## sorted, "spent": [gameId], sorted}: plain data, keyed as everything host-facing is (an address exactly as
## list_properties() prints it, a card by its gameId), so it crosses builds and a person can read it. A copy:
## changing it changes nothing here. Write it with StoryletSave.to_json, which writes a whole number as JS does
## (3, not 3.0).
func save_durable() -> Dictionary:
	var spent: Array = []
	for entry in _durable["shared_cards"]:
		if _spent.has(entry["card"]["id"]):
			spent.append(StoryletBundle.effective_game_id(entry["card"]))
	spent.sort()
	return {
		"schema": StoryletBundle.DURABLE_SCHEMA,
		"content": (_bundle["content"] as Dictionary).duplicate(true),
		"values": Durable.durable_values(_shared, _durable["shared"]),
		"spent": spent,
	}


## Write the engine's durable half into this engine, a fresh one at the top of a new run. Every shared durable
## property takes the memory's value, or its default where the memory carries none that fits, and every spend
## the memory lists is taken out of the world. Nothing else is touched: no run-scoped value, no flow, no spend
## the memory doesn't name. The writes are the host's: silent, and past a `writable: false`, which is the
## story's promise and not the game's.
##
## Returns the report load_game would give, for this half: an address this build doesn't declare durable and
## shared is dropped, a value its declaration no longer takes is retyped, a durable declaration the memory lacks
## is defaulted, and a spend for a card that's no longer a shared durable one-shot is a dropped spent card.
## Another project's memory, or an unknown schema, is refused before anything moves: {} with push_error.
func load_durable(memory) -> Dictionary:
	_last_error = ""
	var refused := Durable.durable_refusal(self, memory)
	if refused != "":
		_refuse("StoryletEngine.load_durable", refused)
		return {}
	var draft := LoadReport.empty_draft()
	var plan := Durable.plan_durable(self, _durable["shared"], _durable["shared_cards"], memory, null, draft)
	var planned: Dictionary = plan["values"]
	for prop in _durable["shared"]:
		var value = planned[prop["address"]]["value"] if planned.has(prop["address"]) \
			else StoryletPropertyBag.default_for(prop["decl"])
		Durable.put_durable(Durable.durable_bag(_shared, prop), str(prop["decl"]["name"]), value)
	for card_id in plan["cards"]:
		_spent[card_id] = true
	return LoadReport.finish_report(_bundle["content"], memory["content"], [], draft)


## What load_game(envelope) would do that isn't a plain restore, without doing any of it: nothing on this engine
## moves. A project mismatch is refused here exactly as load_game refuses it, the one thing neither call will
## tolerate: {} with push_error.
func preview_load(envelope) -> Dictionary:
	_last_error = ""
	var refusal := Inputs.unreadable_save_error(envelope)
	if refusal == "":
		refusal = _project_mismatch(envelope)
	if refusal != "":
		_refuse("StoryletEngine.preview_load", refusal)
		return {}
	var plan := SaveState.plan_load(self, envelope)
	if not plan.has("sections"):
		return plan["report"]
	# Held cards are checked against the values the envelope carries, which only a load puts in place, so the
	# load runs on a scratch engine with its own registry, and this one is left as it was.
	var scratch_opts := {"on_error": _ignore_errors()}
	if _creation_options.has("seed"):
		scratch_opts["seed"] = _creation_options["seed"]
	if _creation_options.get("host_scopes") is Dictionary:
		scratch_opts["host_scopes"] = _creation_options["host_scopes"]
	var scratch := StoryletEngine.new(_bundle, scratch_opts)
	var report: Dictionary = plan["report"]
	# A load the scratch engine would refuse (content naming another engine's scope, which only the game's
	# registry holds) falls back to the plain plan, quietly: the refusal is load_game's to make.
	if scratch._init_error == "" and scratch._external_scope_refusal() == "":
		var loaded := scratch.load_game(envelope)
		if not loaded.is_empty():
			report = loaded
	# Every flow closed and its bags out of the scratch registry, so nothing the scratch engine made outlives
	# this call.
	scratch._drop_run(null)
	return report


## An on_error that says nothing, for preview_load's scratch engine: a static method Callable, so it holds no
## reference to the engine asking and no lambda.
static func _ignore_errors() -> Callable:
	return _say_nothing


static func _say_nothing(_e) -> void:
	pass


## What open_flow(id, {"restore": saved}) would do to a flow of that name, without doing it: the same report
## shape, since a visit parked under one build and resumed under the next raises the same questions.
func preview_flow_restore(id: String, saved: Dictionary) -> Dictionary:
	var draft := LoadReport.empty_draft()
	SaveState.plan_flow_restore(self, id, saved, shared_claims(id), draft)
	return LoadReport.finish_report(_bundle["content"], _bundle["content"], [id], draft)


## Restore: shared state once, then every flow REBUILT from its blob. Handles held from before the load are
## closed and inert; take fresh ones from get_flow() or flows(). Takes "storylets/save@3", "storylets/save@2"
## and "storylets/save@1".
##
## Property values come from the registry. An envelope that carries them (a standalone engine's, or a version 1
## envelope) has them checked, cleaned and moved into the registry here, over fresh defaults. Otherwise the game
## loads its registry itself, before or after this call: each flow's bags are handed back to the registry with
## their values, and the restored flows claim them. The report then covers only what this envelope holds, and
## the registry's own load rule applies to the values.
##
## Returns the load report preview_load would have given: a load forgives drift, which would hide what it cost,
## so the cost comes back whether or not anybody looked first. A foreign save (wrong project, or a schema this
## runtime doesn't read) is refused: {} with push_error, and nothing is touched. So is any load of content that
## names another engine's scope nothing on this registry registered.
func load_game(envelope) -> Dictionary:
	var report := _load_game_into(envelope)
	# The game's own refitting load of its registry lands before this one.
	report_refits()
	return report


func _load_game_into(envelope) -> Dictionary:
	_last_error = ""
	var refusal := Inputs.unreadable_save_error(envelope)
	if refusal == "":
		refusal = _project_mismatch(envelope)
	if refusal == "":
		refusal = _external_scope_refusal()
	if refusal != "":
		_refuse("StoryletEngine.load_game", refusal)
		return {}
	var plan := SaveState.plan_load(self, (envelope as Dictionary).duplicate(true))
	if plan.has("sections"):
		# The envelope carries the values: every bag of this engine back to its defaults, then the cleaned
		# values over them. The engine's own registry takes the save whole. A game's registry may hold values it
		# loaded for other engines, still waiting, so those are added to, never replaced.
		reset()
		if _owns_registry:
			_registry.load(plan["sections"])
		else:
			_registry.load(plan["sections"], {"keep_parked": true})
	else:
		var keep := {}
		for id in (plan["flows"] as Dictionary):
			keep[id] = true
		_drop_run(keep)
	for id in (plan["spent"] as Array):
		_spent[str(id)] = true
	var flows_clean: Dictionary = plan["flows"]
	# Other engines' scopes were checked before anything moved, so no _open here refuses.
	for id in flows_clean:
		_open(str(id), {}, true).restore(flows_clean[id])
	var report: Dictionary = plan["report"]
	if not plan.has("sections"):
		return report
	# With the values in place, every held card is checked as a deal checks it, and what no longer qualifies
	# goes, in the report. A game that loads its own registry has no values here yet, and its next deal does the
	# same.
	var dropped: Array = []
	for id in flows_clean:
		var flow = _flows.get(str(id))
		if flow == null:
			continue
		for e in (flow as StoryletFlow).drop_unqualified():
			dropped.append({"flow": str(id), "hand": e["hand"], "card": e["card"], "reason": e["reason"]})
	if dropped.is_empty():
		return report
	var evicted: Array = (report["evicted"] as Array).duplicate()
	evicted.append_array(dropped)
	report["exact"] = false
	report["evicted"] = LoadReport.sort_evictions(evicted)
	return report


## "" when the save is for this project, else the refusal message.
func _project_mismatch(envelope: Dictionary) -> String:
	var content = envelope.get("content", {})
	if str(content.get("project")) != str(_bundle["content"]["project"]):
		return 'save is for project "%s", bundle is "%s"' % [str(content.get("project")), str(_bundle["content"]["project"])]
	return ""


## "" when this runtime can read the envelope, else the refusal (inputs.gd).
static func _unreadable_save_error(envelope) -> String:
	return Inputs.unreadable_save_error(envelope)


# --- field read helpers -------------------------------------------------------
#
# A box's card and outcome fields as a host reads them. The engine hands a card's fields (and an outcome's) over
# exactly as the bundle wrote them: sparse, so "the card sets nothing" stays distinct from "the card sets the
# default". These fill in the declared defaults when a host wants the whole picture. Patter's game-data helpers
# follow the same rule, and every Storylet Engine runtime carries the same four. Storylet extension values read
# through the same two fillers, given extension_decls; extensions_of reads the values of a node no view carries
# (a deck, a hand, a tag).

## A box's card template, by its gameId (or id). Empty when the box declares none or isn't in the bundle.
static func field_decls(bundle: Dictionary, box: String) -> Array:
	return _field_box(bundle, box).get("fields", [])


## A box's outcome fields, by its gameId (or id). Empty when it declares none.
static func outcome_field_decls(bundle: Dictionary, box: String) -> Array:
	return _field_box(bundle, box).get("outcomeFields", [])


## One field's effective value: the card's (or outcome's) own when it sets one, else the declared default; null
## for a name declared nowhere and set nowhere.
static func field_value(decls: Array, values: Dictionary, name: String) -> Variant:
	if values.has(name):
		return values[name]
	# The declaration's own default is the bundle's, shared by every card that leaves the field out: a
	# structured one is handed out as a copy, or a game changing it would change it for all of them.
	for f in decls:
		if f.get("name") == name:
			var fallback = f.get("default")
			if fallback is Dictionary or fallback is Array:
				return fallback.duplicate(true)
			return fallback
	return null


## Every declared field resolved (the value set, else the default), in declaration order, then any key set with
## no declaration, kept as it is.
static func effective_fields(decls: Array, values: Dictionary) -> Dictionary:
	var out := {}
	for f in decls:
		var v = field_value(decls, values, str(f.get("name", "")))
		if v != null:
			out[f["name"]] = v
	for k in values:
		if not out.has(k):
			out[k] = values[k]
	return out


## One extension's declarations for a node kind ("card", "outcome", "box", "deck", "tagGroup", "tag",
## "handTemplate", "hand", "project"), every default resolved by the compiler. Empty when the bundle has no such
## extension or it declares nothing for the kind. Extension values fill in through the SAME two helpers above,
## given these.
static func extension_decls(bundle: Dictionary, extension: String, kind: String) -> Array:
	var exts = bundle.get("extensions")
	if not (exts is Dictionary) or not (exts.get(extension) is Dictionary):
		return []
	var fields = exts[extension].get("fields")
	if not (fields is Dictionary) or not (fields.get(kind) is Array):
		return []
	return fields[kind]


## A node's extension values, by extension id, raw; {} when it has none or the address names nothing. The
## Dictionary is new, but the values in it are the bundle's own, READ-ONLY, as Patter's are. For the nodes no
## view carries, by the names a game already holds: "project" (no address); "box", "deck", "card" and "hand" by
## gameId; "handTemplate" as "box/template"; "outcome" as "card/outcome"; "tagGroup" and "tag" as "box/name", or
## the bare name for the project map's.
static func extensions_of(bundle: Dictionary, kind: String, address: String = "") -> Dictionary:
	var slash := address.find("/")
	var first := address if slash < 0 else address.substr(0, slash)
	var second := "" if slash < 0 else address.substr(slash + 1)
	var boxes: Array = bundle.get("boxes", [])
	var map = bundle.get("map")
	match kind:
		"project":
			var out := {}
			var exts = bundle.get("extensions")
			if exts is Dictionary:
				for id in exts:
					if exts[id] is Dictionary and exts[id].has("project"):
						var project = exts[id]["project"]
						out[id] = project   # the extension's own project values, read-only
			return out
		"box":
			return _ext_values(_ext_named(boxes, address))
		"deck":
			var decks: Array = []
			for b in boxes:
				decks.append_array(b.get("decks", []))
			return _ext_values(_ext_named(decks, address))
		"card":
			return _ext_values(_ext_named(_ext_cards(boxes), address))
		"outcome":
			if slash < 0:
				return {}
			return _ext_values(_ext_named(_ext_named(_ext_cards(boxes), first).get("outcomes", []), second))
		"hand":
			var hands: Array = []
			for b in boxes:
				hands.append_array(b.get("hands", []))
			return _ext_values(_ext_named(hands, address))
		"handTemplate":
			if slash < 0:
				return {}
			return _ext_values(_ext_named(_ext_named(boxes, first).get("handTemplates", []), second))
		"tagGroup":
			if slash < 0:
				if map is Dictionary and _ext_name(map["group"]) == first:
					return _ext_values(map["group"])
				return {}
			return _ext_values(_ext_named(_ext_named(boxes, first).get("tagGroups", []), second))
		"tag":
			if slash < 0:
				return _ext_values(_ext_named(map["group"].get("tags", []), first)) if map is Dictionary else {}
			var tags: Array = []
			for g in _ext_named(boxes, first).get("tagGroups", []):
				tags.append_array(g.get("tags", []))
			return _ext_values(_ext_named(tags, second))
	return {}


# The name extensions_of addresses a node by: its gameId as the bundle wrote it, else its id (no title
# fallback, as the JS reference reads it).
static func _ext_name(node: Dictionary) -> String:
	var game_id = node.get("gameId")
	return str(game_id) if game_id != null else str(node.get("id", ""))


static func _ext_named(nodes: Array, name: String) -> Dictionary:
	for n in nodes:
		if n is Dictionary and _ext_name(n) == name:
			return n
	return {}


static func _ext_cards(boxes: Array) -> Array:
	var out: Array = []
	for b in boxes:
		for d in b.get("decks", []):
			out.append_array(d.get("cards", []))
	return out


# The node's values themselves, read-only by contract, as the engine's views hand them out: only the Dictionary
# round them is new (no deep copy).
static func _ext_values(node: Dictionary) -> Dictionary:
	var values = node.get("extensions")
	return (values as Dictionary).duplicate(false) if values is Dictionary else {}


static func _field_box(bundle: Dictionary, box: String) -> Dictionary:
	for b in bundle.get("boxes", []):
		if b.get("gameId") == box:
			return b
	for b in bundle.get("boxes", []):
		if b.get("id") == box:
			return b
	return {}
