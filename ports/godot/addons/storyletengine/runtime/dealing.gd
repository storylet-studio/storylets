@tool   # editor-reachable alongside the engine
# The rules of dealing that need no flow: how many copies of a card may be out, whether a card matches an
# ask's tags, how equally ranked cards are ordered, and which cards a hand keeps. The flow runs the ask itself
# (flow.gd); this is what it asks. No class_name: the engine and its flows preload it.
extends RefCounted

## A shared empty stand-in for an absent "tags" bag, so the hot path never allocates one just to iterate
## nothing. Read-only by construction: nothing here writes through it.
const _NO_TAGS := {}


## Is this card scarce across flows? The deck says what the pile is for and the card may override it, as a
## property's flag overrides its scope's default. The deck's flag is passed in once: an ask asks this of every
## card.
static func card_is_shared(card: Dictionary, deck_shared: bool) -> bool:
	return bool(card.get("shared", deck_shared))


## A card whose spend outlives the run: `redraw: "never"`, with `durable` on the card or, failing that, its
## deck. Only "never" can cross a run: a finite cooldown is a turn of a clock that starts again with the run.
static func card_is_durable(card: Dictionary, deck: Dictionary) -> bool:
	var redraw = card.get("redraw", "always")
	if not (redraw is String and redraw == "never"):
		return false
	var durable = card.get("durable")
	if durable == null:
		durable = deck.get("durable")
	return durable is bool and durable


## How many hands of one flow may hold a card at once: one, or any number (`acrossHands`), or, in a bundle
## from before that setting, its `copies`.
static func across_limit(card: Dictionary) -> float:
	var across = card.get("acrossHands")
	if across is String and across == "any":
		return INF
	if across is String and across == "one":
		return 1.0
	return float(card.get("copies", 1))


## How many hands ACROSS EVERY FLOW may hold a shared card at once. It defaults to the per-flow limit, so the
## common case writes one number and only "five in the world, one to a customer" needs both.
static func shared_cap(card: Dictionary) -> float:
	return float(card["sharedCopies"]) if card.has("sharedCopies") else across_limit(card)


## How many slots of one hand a card may fill (`inOneHand`, default 1).
static func in_one_hand_of(card: Dictionary) -> int:
	return int(card.get("inOneHand", 1))


## A scored card's weight among cards of equal rank (default 1).
static func weight_of(s: Dictionary) -> float:
	return float(s["entry"]["card"].get("weight", 1))


## The claims check for one card: a verdict, or "" when there's a copy free. The two limits get different
## verdicts because they mean different things: "claimed" is this flow's own board filling up, and
## "claimed-elsewhere" is somebody else already holding the world's copies. `mine` counts this flow's
## holdings, `world` every live flow's, and `own` what the hand being dealt holds already, which are the
## hand's to keep or give up as it re-ranks, so they claim nothing against it.
static func claim_verdict(card: Dictionary, shared: bool, mine: Dictionary, world: Dictionary, own: float = 0.0) -> String:
	var id: String = card["id"]
	if float(mine.get(id, 0)) - own >= across_limit(card):
		return "claimed"
	if shared and float(world.get(id, 0)) - own >= shared_cap(card):
		return "claimed-elsewhere"
	return ""


## Does a card match the ask's tags? For every bound group the card lists the bound tag or omits the group,
## which is a wildcard unless the group is required. The home group works the other way round: a card homed
## to hands is available only to an ask that binds one of them.
static func tags_match(card: Dictionary, bound_tags: Dictionary, required_groups: Dictionary) -> bool:
	# Not card.get("tags", {}): GDScript builds a default argument eagerly, so that would allocate a fresh
	# Dictionary for every card with no tags, once per candidate card per ask, the hottest loop in the port.
	var card_tags: Dictionary = card["tags"] if card.has("tags") else _NO_TAGS
	var home = card_tags.get(StoryletBundle.PLACE_GROUP)
	if home != null and not (home as Array).is_empty():
		if not bound_tags.has(StoryletBundle.PLACE_GROUP):
			return false
		if not (home as Array).has(bound_tags[StoryletBundle.PLACE_GROUP]):
			return false
	for group_id in bound_tags:
		if group_id == StoryletBundle.PLACE_GROUP:
			continue
		if not card_tags.has(group_id):
			if required_groups.has(group_id):
				return false
			continue
		if not (card_tags[group_id] as Array).has(bound_tags[group_id]):
			return false
	return true


## Rank the cards an ask found, in place: priority, highest first, then specificity, then each run of equals
## in the order order_run gives. Each scored card carries the "index" it was scored at, which makes the sort
## total, so sort_custom's instability can't show. A run of one consumes no draws.
static func rank_scored(scored: Array, held, prng: StoryletMulberry32) -> void:
	var by_rank := func(a: Dictionary, b: Dictionary) -> bool:
		if a["priority"] != b["priority"]:
			return a["priority"] > b["priority"]
		if a["spec"] != b["spec"]:
			return a["spec"] > b["spec"]
		return a["index"] < b["index"]
	scored.sort_custom(by_rank)
	var i := 0
	while i < scored.size():
		var j := i + 1
		while j < scored.size() \
				and scored[j]["priority"] == scored[i]["priority"] \
				and scored[j]["spec"] == scored[i]["spec"]:
			j += 1
		if j - i > 1:
			var run := order_run(scored.slice(i, j), held, prng)
			for k in run.size():
				scored[i + k] = run[k]
		i = j


## One run of equally ranked cards, in the order a deal takes them. Cards the hand already holds come first,
## in the order they were scored, so a re-ranking deal never swaps one for an equal. The rest are shuffled
## when their weights are all equal; otherwise they're drawn by weight, one draw per place but the last: each
## place takes the card whose share of the remaining weight the draw falls in, walking the remaining cards in
## scored order. Both ways draw one number fewer than there are cards left to order, and held cards draw none,
## so unweighted content deals the same either way. `held` is a Dictionary of card id -> count, or null.
static func order_run(run: Array, held, prng: StoryletMulberry32) -> Array:
	var first: Array = []
	var rest: Array = []
	for s in run:
		if held != null and (held as Dictionary).has(s["entry"]["card"]["id"]):
			first.append(s)
		else:
			rest.append(s)
	var weighted := false
	if rest.size() > 1:
		var w0 := weight_of(rest[0])
		for s in rest:
			if weight_of(s) != w0:
				weighted = true
				break
	if weighted:
		var drawn: Array = []
		var left := rest.duplicate()
		while left.size() > 1:
			var total := 0.0
			for s in left:
				total += weight_of(s)
			var r: float = prng.next() * total
			var k := 0
			while k < left.size() - 1 and r >= weight_of(left[k]):
				r -= weight_of(left[k])
				k += 1
			drawn.append(left[k])
			left.remove_at(k)
		drawn.append(left[0])
		return first + drawn
	if rest.size() > 1:
		StoryletMulberry32.shuffle_in_place(rest, prng)
	return first + rest


## The hand a deal makes from a ranking: the top of it, each card as many times as one hand may hold it, up to
## the hand's capacity. Held cards keep their places and newcomers follow in rank order. A held card the
## ranking no longer wants is outranked, and goes back to the stock. {"next": [card id], "outranked": [card
## id]}.
static func top_of_ranking(held: Array, ordered: Array, capacity: float) -> Dictionary:
	var want := {}
	var room := capacity
	for e in ordered:
		if room <= 0.0:
			break
		var n: float = minf(float(in_one_hand_of(e["card"])), room)
		want[e["card"]["id"]] = int(n)
		room -= n
	var next: Array = []
	var outranked: Array = []
	for id in held:
		var n: int = want.get(id, 0)
		if n > 0:
			next.append(id)
			want[id] = n - 1
		else:
			outranked.append(id)
	for e in ordered:
		var id: String = e["card"]["id"]
		for n in int(want.get(id, 0)):
			next.append(id)
		want.erase(id)
	return {"next": next, "outranked": outranked}
