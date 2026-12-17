@tool   # editor-reachable alongside the engine
# Scopes in the registry: the host scopes a bundle declares (`@world`, `@player`, ...), and mounting the
# engine's own shared scopes as it's built. A host scope the game binds is foreign (the game keeps the values);
# one it doesn't bind, on a standalone engine, is self-backed by a bag the registry stores and saves. No
# class_name: the engine preloads it.
#
# Each registration is remembered on the engine (_shared_mounts), in registration order, so a failed hot swap
# can register it again exactly as it was: {"key", "bag"} for an owned bag, or {"key", "resolver", "decls",
# "writable"} for a host scope the game bound. Data, not Callables: a lambda made here would hold the engine,
# and the engine holds the list.
extends RefCounted

const Keys := preload("res://addons/storyletengine/runtime/keys.gd")
const Properties := preload("res://addons/storyletengine/runtime/properties.gd")
const _Values := preload("res://addons/storyletengine/runtime/expr/values.gd")


## The spec in `specs` with this token, case-sensitive, or {}.
static func spec_for(specs: Array, token: String) -> Dictionary:
	for s in specs:
		if s is Dictionary and str(s.get("token", "")) == token:
			return s
	return {}


## Is a host scope's property read-only TO THE STORY? Its own `writable: false`, or its scope's: the story's
## promise, kept at run time as the compiler keeps it at publish.
static func host_read_only(spec: Dictionary, name: String) -> bool:
	for d in spec.get("declarations", []):
		if str(d.get("name", "")) == name and d.get("writable") != null:
			return d["writable"] == false
	return spec.get("writable") == false


## A host scope declaration as the registry takes it, for a foreign scope.
static func foreign_decl(d: Dictionary) -> Dictionary:
	var out := {"name": str(d.get("name", "")), "type": str(d.get("type", ""))}
	for k in ["values", "stages", "default", "writable"]:
		if d.has(k) and d[k] != null:
			out[k] = d[k]
	return out


## A bound host scope's resolver, reading a declared name the game hasn't set (its resolver gives null) as
## that declaration's default: its own "default", else its type's, the value a self-backed scope seeds with.
## So binding a scope never turns a default into unset. Writes, and every name the game has set, go straight
## through, and the game's store is never written. No declarations: the resolver as given. A static function
## with the data bound, never a lambda (a kept lambda aborts a C# game as it quits). Patterplay's rule, the
## same on every runtime.
static func with_declared_defaults(resolver: Dictionary, decls: Array) -> Dictionary:
	if decls.is_empty() or not (resolver.get("get") is Callable):
		return resolver
	var by_name := {}
	for d in decls:
		var n := str(d.get("name", ""))
		if not by_name.has(n):
			by_name[n] = d
	var out := {"get": _read_or_default.bind(resolver["get"], by_name)}
	if resolver.has("set"):
		out["set"] = resolver["set"]
	return out


## The game's value for `name`, or its declared default when the game gives null. Names match as written, as
## the engine's host scopes do. A flags default is a fresh copy each read, so no default is ever shared.
static func _read_or_default(name: String, getter: Callable, by_name: Dictionary) -> Variant:
	var v = getter.call(name)
	if v != null:
		return v
	var d = by_name.get(name)
	if d == null:
		return v
	return StoryletPropertyBag._copy_value(_Values.to_value(StoryletPropertyBag.default_for(d)))


## A self-backed host scope's declarations: the scope's own `writable` folded into each, since an owned bag
## reads writability per declaration.
static func self_backed_decls(spec: Dictionary) -> Array:
	var out: Array = []
	for d in spec.get("declarations", []):
		var decl := foreign_decl(d)
		if not decl.has("writable") and spec.get("writable") != null:
			decl["writable"] = bool(spec["writable"])
		out.append(decl)
	return out


## Every declared host scope's properties as examiner rows, read through its resolver, in bundle order (an
## opaque scope declares none, so lists none).
static func host_rows(engine) -> Array:
	var out: Array = []
	for token in engine._host_scopes:
		for d in (engine._host_scopes[token]["spec"] as Dictionary).get("declarations", []):
			var value = engine.host_get(token, d["name"])
			# A host scope is foreign, so it's writable when its resolver can be written at all AND its
			# declaration allows it: the registry's own rule for a foreign scope. `writable: false` shows here so
			# a state panel can tell the game's value from the story's; the panel can still edit it, since the
			# host's set_property writes as the host.
			var row := {"path": "%s.%s" % [token, d["name"]], "name": d["name"], "type": d.get("type", "string"),
				"value": value if value != null else d.get("default"), "default": d.get("default"),
				"writable": engine.host_can_set(token) and not engine.host_read_only(token, d["name"])}
			if d.has("values"):
				row["values"] = d["values"]
			if d.has("stages"):
				row["stages"] = d["stages"]
			out.append(row)
	return out


## Register the engine's shared bags and the host scopes, and set up each host scope's read and write seams.
## Once, for the engine's life: a reset or a load reseeds the bags in place, so the registry never sees them
## come and go. Returns the registry's refusal (a token clash), or "". A refusal part way through takes back
## everything this call registered, keeping the values, so the game's registry is left as it was.
static func mount_shared_scopes(engine, bound: Dictionary) -> String:
	var declared := StoryletBundle.host_scopes(engine._bundle)
	var registered: Array[String] = []
	var refused := _mount_shared_bags(engine, registered)
	if refused == "":
		refused = _mount_bound_scopes(engine, bound, declared, registered)
	if refused == "" and engine._owns_registry:
		refused = _self_back_host_scopes(engine, bound, declared, registered)
	if refused != "":
		for key in registered:
			engine._registry.remove(key, {"keep": true})
		engine._shared_mounts = []
		engine._host_scopes = {}
		return refused
	_serve_host_scopes(engine, bound, declared)
	return ""


## `story`, then every shared owned bag that declares something. `story` is registered whether or not the
## bundle declares a shared @story property, because registering the token is what makes a clash show straight
## away. Each bag claims the values the game loaded into the registry first.
static func _mount_shared_bags(engine, registered: Array[String]) -> String:
	var shared: Dictionary = engine._shared
	var refused := _mount(engine, {"key": "story", "bag": shared["story"]})
	if refused != "":
		return refused
	registered.append("story")
	for kind in Properties.OWNED_KINDS:
		for id in shared[kind]:
			var bag: StoryletPropertyBag = shared[kind][id]
			if bag.declarations().is_empty():
				continue   # holds nothing: not registered
			refused = _mount(engine, {"key": Keys.shared_key(kind, id), "bag": bag})
			if refused != "":
				return refused
			registered.append(Keys.shared_key(kind, id))
	return ""


## Each scope the game binds, as a foreign scope: the game keeps the values, and the registry never saves them.
## Its declarations (types, read-only) come from the bundle. A token the bundle doesn't declare is reported,
## never folded to a declared spelling, since folding would make a second spelling of the scope. Another
## engine's scope the content names is that engine's to declare.
static func _mount_bound_scopes(engine, bound: Dictionary, declared: Array, registered: Array[String]) -> String:
	for token in bound:
		var resolver = bound[token]
		if resolver == null:
			continue
		var t := str(token)
		var spec := spec_for(declared, t)
		if spec.is_empty() and not engine._external_scopes.has(t):
			var near := ""
			for d in declared:
				if str(d.get("token", "")).to_lower() == t.to_lower():
					near = str(d.get("token", ""))
					break
			engine._setup.append([t, ('"host_scopes" binds "%s", which this bundle doesn\'t declare: it declares "%s", and a scope\'s token is case-sensitive' % [t, near])
				if near != "" else ('"host_scopes" binds "%s", which this bundle doesn\'t declare' % t)])
		var foreign := {"get": resolver["get"]}
		if resolver.get("set") is Callable:
			foreign["set"] = resolver["set"]
		var decls: Array = []
		for d in spec.get("declarations", []):
			decls.append(foreign_decl(d))
		foreign = with_declared_defaults(foreign, decls)
		var refused := _mount(engine, {"key": t, "resolver": foreign, "decls": decls, "writable": spec.get("writable", true) != false})
		if refused != "":
			return refused
		registered.append(t)
	return ""


## Each declared host scope nobody bound, on a standalone engine. It's its own game, so it self-backs the
## scope from its declared defaults, declarations and all, as a property the registry stores and SAVES. The
## bag keeps `writable: false`, so an examiner still shows it, and the kernel lets a host write past it. Given
## the GAME's registry, the engine registers nothing here: those scopes are the game's to register.
static func _self_back_host_scopes(engine, bound: Dictionary, declared: Array, registered: Array[String]) -> String:
	var registry = engine._registry
	for spec in declared:
		var token := str(spec.get("token", ""))
		if token == "" or bound.get(token) != null or registry.has(token):
			continue
		var refused: String = registry.define_owned(token, self_backed_decls(spec), {"normalise": Properties.identity(), "path_prefix": token + ".", "owner": Keys.OWNER})
		if refused != "":
			return refused
		registered.append(token)
		engine._shared_mounts.append({"key": token, "bag": registry.owned_bag(token)})
	return ""


## The engine's view of each declared host scope: {"spec": the bundle's, "bound": the game's resolver or null,
## "can_set": false for a resolver bound with no "set", "self_backed": the engine backs it, so the registry
## stores and saves it}. A bound resolver is opaque and keeps whatever rule the game has, so the story's
## `writable: false` is kept by host_read_only before the write seam is reached.
static func _serve_host_scopes(engine, bound: Dictionary, declared: Array) -> void:
	var mounted := {}
	for m in engine._shared_mounts:
		mounted[m["key"]] = true
	engine._host_scopes = {}
	for spec in declared:
		var token := str(spec.get("token", ""))
		var resolver = bound.get(token)
		engine._host_scopes[token] = {
			"spec": spec,
			"bound": resolver,
			"can_set": resolver == null or resolver.get("set") is Callable,
			"self_backed": resolver == null and mounted.has(token),
		}


## Register one shared scope, and remember how. Returns the registry's refusal, or "".
static func _mount(engine, m: Dictionary) -> String:
	var refused := register_mount(engine, m)
	if refused == "":
		engine._shared_mounts.append(m)
	return refused


## One remembered registration into the registry, again. Returns the refusal, or "".
static func register_mount(engine, m: Dictionary) -> String:
	if m.has("resolver"):
		return engine._registry.define_foreign(m["key"], m["resolver"], m["decls"], {"normalise": Properties.identity(), "writable": m.get("writable", true), "owner": Keys.OWNER})
	return engine._registry.mount_owned(m["key"], m["bag"], {"owner": Keys.OWNER})
