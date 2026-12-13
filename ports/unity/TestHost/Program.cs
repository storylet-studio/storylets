// The corpus TestHost: load corpus.json and replay every family through the C#
// Storylet Engine runtime, asserting the results the JS reference produces -
// the port's half of the parity contract. The four runner obligations are
// documented in packages/conformance/src/runner.ts and re-implemented here
// exactly.
//
//   dotnet run --project ports/unity/TestHost [-- <path-to-corpus.json>]
//
// Families: expressions (evaluator + dialect), specificity (matched-constraint
// scorer), peek (bundle + one ask, asked twice), scripted (deals, plays,
// turns, save/load), load (a bundle the engine must refuse at construction).

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StoryletStudio.StoryletEngine;
using Wildwinter.Expr;
using Wildwinter.Expr.Testing;

namespace StoryletStudio.StoryletEngine.TestHost
{
    internal static partial class Program
    {
        private static int _fails;

        private static int Main(string[] args)
        {
            // The manual Live Link pairing check (LiveLinkFixture.Connect): not a
            // corpus run, it needs a listening Storyletter.
            if (args.Length > 0 && args[0] == "--live-link-connect")
            {
                var corpus = FindCorpus();
                if (corpus == null) { Console.Error.WriteLine("repo root not found"); return 2; }
                var repoRoot = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(corpus), "..", ".."));
                return LiveLinkFixture.Connect(repoRoot, args.Length > 1 ? args[1] : StoryletLiveLink.DefaultUrl);
            }

            string path = args.Length > 0 ? args[0] : FindCorpus();
            if (path == null || !File.Exists(path))
            {
                Console.Error.WriteLine($"corpus not found: {path ?? "packages/conformance/corpus.json"}");
                return 2;
            }

            var root = JObject.Parse(File.ReadAllText(path));
            int version = root.Value<int>("version");

            var expressions = (JArray)root["expressions"];
            var specificity = (JArray)root["specificity"];
            var peek = (JArray)root["peek"];
            var scripted = (JArray)root["scripted"];
            // Absent before corpus version 10, which is an empty family rather
            // than a failure: an older corpus simply has no load cases.
            var load = root["load"] as JArray ?? new JArray();
            // Corpus version 26: the version check. Absent is a failure, not an
            // empty family, so a stale corpus can't pass it by having none.
            var versions = root["versions"] as JArray;
            if (versions == null) Fail("versions", "section", "corpus has no versions section (corpus 26)");
            versions ??= new JArray();

            int e = RunExpressions(expressions);
            int sp = RunSpecificity(specificity);
            int p = RunPeek(peek);
            int s = RunScripted(scripted);
            int ld = RunLoad(load);
            int vr = RunVersions(versions);
            // Read-only @world with a HOST resolver bound: the corpus case pins the
            // self-backed (kernel) path; this reaches the engine's own check, which
            // only a bound resolver does. Same probe in the JS, C++ and Godot harnesses.
            foreach (var c in scripted)
            {
                var cname = c.Value<string>("name") ?? "";
                if (!cname.StartsWith("an outcome may not write a read-only")) continue;
                foreach (var f in RunReadOnlyWorldProbe((JObject)c["bundle"])) { Fail("scripted", cname, f); s = Math.Max(0, s - 1); }
                foreach (var f in RunLoadedDeclWritable((JObject)c["bundle"])) { Fail("scripted", cname, f); s = Math.Max(0, s - 1); }
                foreach (var f in RunSelfWorldExaminer((JObject)c["bundle"])) { Fail("scripted", cname, f); s = Math.Max(0, s - 1); }
            }
            int d = RunDescribe(peek);
            int th = RunTraceHandlers(peek);
            int re = RunReentrantDeals(scripted);
            int m = RunDescribeMaps();
            int l = RunLiveLinkFixture(path);

            Console.WriteLine($"corpus version {version}");
            Console.WriteLine($"describeBundle checks: {d}/1  maps: {m}/1  live-link fixture: {l}/1  trace handlers: {th}/1  re-entrant deals: {re}/1");
            Console.WriteLine(
                $"expressions: {e}/{expressions.Count}  specificity: {sp}/{specificity.Count}  " +
                $"peek: {p}/{peek.Count}  scripted: {s}/{scripted.Count}  load: {ld}/{load.Count}  versions: {vr}/{versions.Count}");
            // The expr parity corpus sits beside ours, vendored from ../expr. Absent is
            // a FAILURE, not a skip: a parity gate that quietly does nothing when its
            // fixture is missing is the shape of check this codebase has been bitten by.
            string exprPath = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)) ?? ".", "expr-corpus.json");
            if (!File.Exists(exprPath))
            {
                Console.Error.WriteLine($"expr parity corpus not found: {exprPath}");
                return 2;
            }
            var exprRoot = JObject.Parse(File.ReadAllText(exprPath));
            var xprng = (JArray)exprRoot["prng"];
            var xexpr = (JArray)exprRoot["expressions"];
            // Corpus v4's two families: gates over quality ladders, and the host's
            // stage helpers. Absent is a failure, as the file itself is.
            var xqual = exprRoot["qualities"] as JArray;
            var xstage = exprRoot["stages"] as JArray;
            if (xqual == null || xstage == null) Fail("expr corpus", "families", "no qualities or stages family (corpus v4)");
            xqual ??= new JArray();
            xstage ??= new JArray();
            int xp = RunExprPrng(xprng);
            int xe = RunExpressions(xexpr, "expressions");
            int xq = RunExpressions(xqual, "qualities");
            int xs = RunStages(xstage);
            Console.WriteLine(
                $"expr corpus v{exprRoot.Value<int>("version")} - " +
                $"prng: {xp}/{xprng.Count}  expressions: {xe}/{xexpr.Count}  qualities: {xq}/{xqual.Count}  stages: {xs}/{xstage.Count}");

            // The registry corpus (packages/scoperegistry/corpus.json in ../expr) sits beside
            // it too, and runs through the vendored shared ScopeRegistry. It is the registry's
            // contract, the `writable` rule included. Absent is a failure here as well:
            // RegistryCorpus.Run reports a missing file as one.
            var registry = RegistryCorpus.Run(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)) ?? ".", "registry-corpus.json"));
            foreach (var f in registry.Failures) { _fails++; Console.Error.WriteLine($"  FAIL [registry corpus] {f}"); }
            Console.WriteLine($"registry corpus: {registry.Passed}/{registry.Total}");

            // One registry per game, from the game's side: the port of the JS
            // runtime's one-registry.test.ts (keys, owner label, what SaveGame
            // leaves to the game, loading in either order, save@1 still read).
            var oneRegistry = OneRegistry.Run();
            foreach (var f in oneRegistry.Failures) { _fails++; Console.Error.WriteLine($"  FAIL [one registry] {f}"); }
            Console.WriteLine($"one registry: {oneRegistry.Passed}/{oneRegistry.Total}");

            // Durable state from the game's side (ruling H): the port of the JS
            // runtime's durable.test.ts (the wire text of a half, the refusals,
            // a memory loaded into an engine that is not fresh).
            var durable = Durable.Run();
            foreach (var f in durable.Failures) { _fails++; Console.Error.WriteLine($"  FAIL [durable] {f}"); }
            Console.WriteLine($"durable: {durable.Passed}/{durable.Total}");

            // The save helpers' @world order, from the game's side: the port of
            // the runtime helpers' save.test.ts (the container takes the saved world before
            // the load checks the hand; a refused load puts it back).
            var saves = SaveHelpers.Run();
            foreach (var f in saves.Failures) { _fails++; Console.Error.WriteLine($"  FAIL [save helpers] {f}"); }
            Console.WriteLine($"save helpers: {saves.Passed}/{saves.Total}");

            Console.WriteLine(_fails == 0 ? "ALL PASS" : $"{_fails} FAILED");
            return _fails == 0 ? 0 : 1;
        }

        /// <summary>Walk up from the working directory and the binary for the
        /// repo's packages/conformance/corpus.json.</summary>
        private static string FindCorpus()
        {
            foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
            {
                var dir = new DirectoryInfo(start);
                while (dir != null)
                {
                    var candidate = Path.Combine(dir.FullName, "packages", "conformance", "corpus.json");
                    if (File.Exists(candidate)) return candidate;
                    dir = dir.Parent;
                }
            }
            return null;
        }

        /// <summary>The Live Link client held to the shared fixture beside the
        /// corpus (packages/conformance/live-link/): same repo root as the corpus.</summary>
        private static int RunLiveLinkFixture(string corpusPath)
        {
            var repoRoot = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(corpusPath), "..", ".."));
            try
            {
                var failures = LiveLinkFixture.Run(repoRoot);
                foreach (var f in failures) Fail("live-link", "fixture", f);
                var applyFailures = LiveLinkFixture.RunApply(repoRoot);
                foreach (var f in applyFailures) Fail("live-link", "apply", f);
                var reconnectFailures = LiveLinkReconnect.Run(repoRoot);
                foreach (var f in reconnectFailures) Fail("live-link", "reconnect", f);
                if (failures.Count == 0 && applyFailures.Count == 0 && reconnectFailures.Count == 0) return 1;
            }
            catch (Exception ex)
            {
                Fail("live-link", "fixture", ex.Message);
            }
            return 0;
        }

        /// <summary>A case's seed as the number JS reads. A seed past 2^63
        /// (1e19 in corpus version 12) is an integer too big for a long, which
        /// Newtonsoft holds as a BigInteger that Value&lt;double&gt; cannot
        /// convert; JS sees an ordinary number. Absent is 0, as the reference
        /// runner has it.</summary>
        private static double SeedOf(JToken t)
        {
            if (t == null || t.Type == JTokenType.Null) return 0;
            if (t is JValue v && v.Value is System.Numerics.BigInteger big) return (double)big;
            return t.Value<double>();
        }

        /// <summary>A peek op's cap. The corpus tells a JSON null from an absent
        /// key (version 12): absent is no cap, and null is the reference's
        /// peek(n = null), which Math.max(null, 0) reads as 0 and so returns
        /// nothing. C#'s int? has one null for both, and it means "no cap", so
        /// a JSON null reaches the port as the cap JS gives it: 0.</summary>
        private static int? PeekCap(JToken op)
        {
            var t = op["n"];
            if (t == null) return null;
            if (t.Type == JTokenType.Null) return 0;
            return t.Value<int>();
        }

        private static void Fail(string family, string name, string detail)
        {
            _fails++;
            Console.Error.WriteLine($"  FAIL [{family}] {name}: {detail}");
        }

        private static bool ConditionPasses(ExprValue v)
        {
            if (v.IsBool) return v.AsBool;
            if (v.IsNumber) return v.AsNumber != 0;
            return false;
        }

        // -- expressions ----------------------------------------------------------

        private static EvalContext ScopesContext(JObject scopes)
        {
            var ctx = new EvalContext();
            foreach (var scope in scopes)
            {
                var bag = new OrderedMap<string, ExprValue>();
                foreach (var prop in (JObject)scope.Value) bag.Set(prop.Key, StoryletJson.ToValue(prop.Value));
                ctx.Scopes[scope.Key] = new BagScope(bag);
            }
            return ctx;
        }


        // -- the @wildwinter/expr parity corpus ---------------------------------
        //
        // A SECOND corpus, authored in ../expr and vendored here, holding the
        // primitives both product families share and neither family's own corpus
        // tests: seed coercion, the PRNG draw and state sequence, operator typing,
        // short-circuiting, value equality and the comparison rules. The evaluator
        // is exercised only incidentally by the storylet corpus (through dealing),
        // so a divergence in expr itself failed nothing anywhere until this existed.
        //
        // Its `expressions` section has the same shape as ours and reuses
        // RunExpressions; only the PRNG section is new.

        /// <summary>JSON has no literal for the non-finite doubles, and they are exactly
        /// the interesting coercion cases, so the corpus carries them as strings.</summary>
        private static double ExprSeed(JToken v)
        {
            if (v.Type != JTokenType.String) return v.ToObject<double>();
            switch (v.ToObject<string>())
            {
                case "NaN": return double.NaN;
                case "Infinity": return double.PositiveInfinity;
                case "-Infinity": return double.NegativeInfinity;
                default: throw new Exception($"unknown seed literal: {v.ToObject<string>()}");
            }
        }

        private static int RunExprPrng(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                var prng = new Mulberry32(ExprSeed(c["seed"]));

                uint wantSeed = c.Value<uint>("expectSeedState");
                if (prng.State != wantSeed)
                {
                    Fail("expr/prng", name, $"seed state {prng.State}, expected {wantSeed}");
                    continue;
                }

                var states = (JArray)c["expectStates"];
                var draws = (JArray)c["expectDraws"];
                bool ok = true;
                for (int i = 0; i < states.Count && ok; i++)
                {
                    double d = prng.Next();
                    // The corpus pins the draw's NUMERATOR, an exact uint32, so no port
                    // is held to another language's float printing.
                    uint gotDraw = (uint)Math.Round(d * 4294967296.0);
                    uint wantDraw = draws[i].ToObject<uint>();
                    uint wantState = states[i].ToObject<uint>();
                    if (gotDraw != wantDraw)
                    {
                        Fail("expr/prng", name, $"draw {i + 1} is {gotDraw}, expected {wantDraw}");
                        ok = false;
                    }
                    else if (prng.State != wantState)
                    {
                        Fail("expr/prng", name, $"state after draw {i + 1} is {prng.State}, expected {wantState}");
                        ok = false;
                    }
                    else if (!(d >= 0.0 && d < 1.0))
                    {
                        Fail("expr/prng", name, $"draw {i + 1} is {d}, outside [0, 1)");
                        ok = false;
                    }
                }
                if (ok) pass++;
            }
            return pass;
        }

        private static int RunExpressions(JArray cases, string family = "expressions")
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                var expectError = c.Value<bool?>("expectError") ?? false;
                try
                {
                    var node = StoryletJson.ToAst(c["ast"]);
                    var ctx = ScopesContext((JObject)c["scopes"]);
                    // A quality case's ladders, keyed "scope.name", answer the
                    // evaluator's quality channel.
                    if (c["qualities"] is JObject ladders)
                    {
                        ctx.Qualities = (scope, prop) =>
                            ladders[scope + "." + prop] is JArray l ? l.Select(x => x.Value<string>()).ToList() : null;
                    }
                    // The reference runner always supplies a PRNG (seed ?? 0).
                    var prng = new Mulberry32(SeedOf(c["seed"]));
                    ctx.Host = new StoryletsHost { NextRandom = prng.Next };

                    ExprValue actual;
                    string error = null;
                    try
                    {
                        actual = Expr.Evaluate(node, ctx, StoryletsDialect.Instance);
                    }
                    catch (Exception ex)
                    {
                        actual = null;
                        error = ex.Message;
                    }

                    if (expectError)
                    {
                        if (error != null) pass++;
                        else Fail(family, name, $"expected an eval error, got {actual.ToJsonString()}");
                    }
                    else if (error != null)
                    {
                        Fail(family, name, $"unexpected error: {error}");
                    }
                    else
                    {
                        var expected = StoryletJson.ToValue(c["expected"]);
                        if (actual.ValueEquals(expected)) pass++;
                        else Fail(family, name, $"expected {expected.ToJsonString()}, got {actual.ToJsonString()}");
                    }
                }
                catch (Exception ex)
                {
                    Fail(family, name, ex.Message);
                }
            }
            return pass;
        }

        /// <summary>The host's stage helpers over a ladder (corpus v4), through
        /// the vendored kernel's Stages: a position, -1, 0, 1 or a stage name,
        /// or an error where the case expects one.</summary>
        private static int RunStages(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                var expectError = c.Value<bool?>("expectError") ?? false;
                var ladder = ((JArray)c["ladder"]).Select(x => x.Value<string>()).ToList();
                var args = ((JArray)c["args"]).Select(StoryletJson.ToValue).ToList();
                object actual = null;
                string error = null;
                try
                {
                    switch (c.Value<string>("call"))
                    {
                        case "index": actual = (double)Stages.Index(ladder, args[0]); break;
                        case "compare": actual = (double)Stages.Compare(ladder, args[0], args[1]); break;
                        case "next": actual = Stages.Next(ladder, args[0]); break;
                        default: error = $"unknown call {c.Value<string>("call")}"; break;
                    }
                }
                catch (Exception ex)
                {
                    error = ex.Message;
                }
                if (expectError)
                {
                    if (error != null) pass++;
                    else Fail("stages", name, $"expected an error, got {actual}");
                }
                else if (error != null)
                {
                    Fail("stages", name, $"unexpected error: {error}");
                }
                else
                {
                    var expected = c["expected"];
                    var same = expected.Type == JTokenType.String
                        ? actual is string str && str == expected.Value<string>()
                        : actual is double d && d == expected.Value<double>();
                    if (same) pass++;
                    else Fail("stages", name, $"expected {expected}, got {actual}");
                }
            }
            return pass;
        }

        // -- specificity ----------------------------------------------------------

        private static int RunSpecificity(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                try
                {
                    var node = StoryletJson.ToAst(c["ast"]);
                    var ctx = ScopesContext((JObject)c["scopes"]);
                    int actual = Specificity.MatchedSpecificity(node, n =>
                    {
                        try
                        {
                            return ConditionPasses(Expr.Evaluate(n, ctx, StoryletsDialect.Instance));
                        }
                        catch (Exception)
                        {
                            return false;
                        }
                    });
                    int expected = c.Value<int>("expected");
                    if (actual == expected) pass++;
                    else Fail("specificity", name, $"expected {expected}, got {actual}");
                }
                catch (Exception ex)
                {
                    Fail("specificity", name, ex.Message);
                }
            }
            return pass;
        }

        // -- shared scripted/peek plumbing ------------------------------------------

        /// <summary>Direct store writes for setup and setState: story/world are
        /// single bags; box/deck/hand/value are keyed by the owner's GAMEID
        /// (design/engine-server.md 4.4). The internal id is still accepted on
        /// input for this release and raises a diagnostic; it is refused after
        /// the next lockstep release, in every scope including "value". A
        /// "value" key is the tag's gameId where one tag in the bundle carries
        /// it, and the box-qualified "&lt;boxGameId&gt;/&lt;tagGameId&gt;"
        /// otherwise: two boxes may each name a tag "docks", so the short form
        /// is refused there and the qualified one is accepted always.</summary>
        private static void ApplyState(Flow session, JObject selector)
        {
            ApplyScopes(session, selector);
            // Corpus 23: any other host scope's values, by token, each
            // written as `<token>.<name>`.
            if (selector["host"] is JObject hosts)
            {
                foreach (var host in hosts)
                {
                    foreach (var prop in (JObject)host.Value)
                    {
                        session.SetProperty($"{host.Key}.{prop.Key}", StoryletJson.ToValue(prop.Value));
                    }
                }
            }
            ApplyOwned(session, selector);
        }

        private static void ApplyScopes(Flow session, JObject selector)
        {
            foreach (var scope in new[] { "story", "world" })
            {
                if (!(selector[scope] is JObject bag)) continue;
                foreach (var prop in bag)
                {
                    session.SetProperty($"{scope}.{prop.Key}", StoryletJson.ToValue(prop.Value));
                }
            }
        }

        private static void ApplyOwned(Flow session, JObject selector)
        {
            foreach (var kind in new[] { "box", "deck", "hand", "value" })
            {
                if (!(selector[kind] is JObject byId)) continue;
                foreach (var entry in byId)
                {
                    foreach (var prop in (JObject)entry.Value)
                    {
                        session.SetProperty($"{kind}.{entry.Key}.{prop.Key}", StoryletJson.ToValue(prop.Value));
                    }
                }
            }
        }

        /// <summary>"turn.&lt;boxId&gt;" reads that box's clock (schema 3.4);
        /// everything else is a property path.</summary>
        private static ExprValue ReadState(Flow session, string path)
        {
            return path.StartsWith("turn.", StringComparison.Ordinal)
                ? ExprValue.Num(session.Turn(path.Substring("turn.".Length)))
                : session.GetProperty(path);
        }

        private static List<string> Ids(IEnumerable<DealtCard> cards) => cards.Select(card => card.Id).ToList();

        private static List<string> StringList(JToken token) =>
            token == null ? null : ((JArray)token).Select(t => t.Value<string>()).ToList();

        private static bool SameList(List<string> a, List<string> b)
        {
            if (a.Count != b.Count) return false;
            for (int i = 0; i < a.Count; i++) if (a[i] != b[i]) return false;
            return true;
        }

        private static string Show(IEnumerable<string> list) =>
            "[" + string.Join(",", list.Select(s => "\"" + s + "\"")) + "]";

        // -- outcome fields ---------------------------------------------------------
        //
        // Compared as MAPS, key order left out of it: an outcome's fields are the
        // bundle's own object and no runtime promises the order it walks them in.
        // An outcome that carries none reads as empty, so a null map and a `{}`
        // expectation agree.

        private static bool FieldsMatch(OrderedMap<string, ExprValue> actual, JObject expected)
        {
            var count = actual == null ? 0 : actual.Count;
            if (count != expected.Count) return false;
            foreach (var pair in expected)
            {
                if (actual == null || !actual.TryGetValue(pair.Key, out var value)) return false;
                if (!value.ValueEquals(StoryletJson.ToValue(pair.Value))) return false;
            }
            return true;
        }

        private static string ShowFields(OrderedMap<string, ExprValue> fields)
        {
            if (fields == null) return "{}";
            var parts = fields.Keys.OrderBy(k => k, StringComparer.Ordinal)
                .Select(k => "\"" + k + "\":" + fields[k].ToJsonString());
            return "{" + string.Join(",", parts) + "}";
        }

        /// <summary>A neutral JSON tree (OrderedMap / List / bool / double /
        /// string / null) as canonical text, object keys sorted: two trees are
        /// the same JSON exactly when their texts match, key order ignored, as
        /// the JS runner's sameJson compares.</summary>
        private static string ShowJson(object tree)
        {
            switch (tree)
            {
                case null: return "null";
                case bool b: return b ? "true" : "false";
                case double d: return d.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
                case string str: return JsonConvert.ToString(str);
                case OrderedMap<string, object> map:
                    return "{" + string.Join(",", map.Keys.OrderBy(k => k, StringComparer.Ordinal)
                        .Select(k => JsonConvert.ToString(k) + ":" + ShowJson(map[k]))) + "}";
                case OrderedMap<string, OrderedMap<string, object>> nested:
                    return "{" + string.Join(",", nested.Keys.OrderBy(k => k, StringComparer.Ordinal)
                        .Select(k => JsonConvert.ToString(k) + ":" + ShowJson(nested[k]))) + "}";
                case List<object> list: return "[" + string.Join(",", list.Select(ShowJson)) + "]";
                default: throw new Exception($"not a JSON tree: {tree.GetType().Name}");
            }
        }

        /// <summary>The `scribble` op on one view: its fields only (extension
        /// values are read-only, and handed out uncopied, from corpus 22). A
        /// field value is an immutable ExprValue, so only the map itself can be
        /// defaced.</summary>
        private static void ScribbleView(OrderedMap<string, ExprValue> fields)
        {
            if (fields == null) return;
            foreach (var k in fields.Keys.ToList()) fields.Set(k, ExprValue.Str("scribbled"));
            fields.Set("scribbled", ExprValue.Str("scribbled"));
        }

        private static string ShowJsonFields(JObject fields)
        {
            var parts = fields.Properties().OrderBy(p => p.Name, StringComparer.Ordinal)
                .Select(p => "\"" + p.Name + "\":" + StoryletJson.ToValue(p.Value).ToJsonString());
            return "{" + string.Join(",", parts) + "}";
        }

        // -- the load report (design/engine-server.md 4.9) --------------------------
        //
        // A report's lists are compared as SORTED lists of canonical strings, not
        // as objects: key order in a struct is not a contract, and four runtimes
        // have four idioms for one of these entries. An absent flow (the shared
        // half) canonicalises to the empty string, which is why the separator is a
        // character no id, gameId or property name can hold.

        private const string FieldSep = "\u001f";

        private static List<string> SortedKeys(IEnumerable<string> keys)
        {
            var list = new List<string>(keys);
            list.Sort(StringComparer.Ordinal);
            return list;
        }

        private static List<string> WantKeys(JToken array, params string[] fields)
        {
            var keys = new List<string>();
            foreach (var entry in (JArray)array)
            {
                var parts = new List<string>();
                foreach (var f in fields) parts.Add(entry.Value<string>(f) ?? "");
                keys.Add(string.Join(FieldSep, parts));
            }
            return SortedKeys(keys);
        }

        /// <summary>The whole report as one comparable string, for "did the
        /// preview predict the restore".</summary>
        private static string ReportShape(LoadReport r)
        {
            var parts = new List<string>
            {
                r.Exact ? "exact" : "inexact", r.Project,
                r.Version.Saved, r.Version.Bundle, r.Hash.Saved, r.Hash.Bundle,
                Show(r.Flows),
                Show(r.Evicted.Select(e => string.Join(FieldSep, e.Flow, e.Hand, e.Card, e.Reason))),
                Show(r.DroppedCooldowns.Select(x => string.Join(FieldSep, x.Flow, x.Card))),
                Show(r.DroppedSpent),
                Show(r.DroppedProperties.Select(p => string.Join(FieldSep, p.Flow ?? "", p.Path))),
                Show(r.DefaultedProperties.Select(p => string.Join(FieldSep, p.Flow ?? "", p.Path))),
                Show(r.RetypedProperties.Select(p => string.Join(FieldSep, p.Flow ?? "", p.Path))),
            };
            return string.Join(" ", parts);
        }

        /// <summary>Check the fields expectReport names, and only those.</summary>
        private static void CheckReport(string at, JToken expected, LoadReport actual, List<string> failures)
        {
            if (!(expected is JObject want)) return;
            void Cmp(string field, string wantShown, string gotShown)
            {
                if (wantShown != gotShown) failures.Add($"{at}: report.{field} expected {wantShown}, got {gotShown}");
            }
            if (want["exact"] != null) Cmp("exact", want.Value<bool>("exact") ? "true" : "false", actual.Exact ? "true" : "false");
            if (want["project"] != null) Cmp("project", want.Value<string>("project"), actual.Project);
            if (want["version"] is JObject v)
            {
                Cmp("version.saved", v.Value<string>("saved"), actual.Version.Saved);
                Cmp("version.bundle", v.Value<string>("bundle"), actual.Version.Bundle);
            }
            if (want["hash"] is JObject h)
            {
                Cmp("hash.saved", h.Value<string>("saved"), actual.Hash.Saved);
                Cmp("hash.bundle", h.Value<string>("bundle"), actual.Hash.Bundle);
            }
            if (want["flows"] is JArray flows)
            {
                Cmp("flows", Show(flows.Select(x => x.Value<string>())), Show(actual.Flows));
            }
            if (want["evicted"] != null)
            {
                Cmp("evicted", Show(WantKeys(want["evicted"], "flow", "hand", "card", "reason")),
                    Show(SortedKeys(actual.Evicted.Select(e => string.Join(FieldSep, e.Flow, e.Hand, e.Card, e.Reason)))));
            }
            if (want["droppedCooldowns"] != null)
            {
                Cmp("droppedCooldowns", Show(WantKeys(want["droppedCooldowns"], "flow", "card")),
                    Show(SortedKeys(actual.DroppedCooldowns.Select(x => string.Join(FieldSep, x.Flow, x.Card)))));
            }
            if (want["droppedSpent"] is JArray spent)
            {
                Cmp("droppedSpent", Show(SortedKeys(spent.Select(x => x.Value<string>()))), Show(SortedKeys(actual.DroppedSpent)));
            }
            var propFields = new (string Name, List<LoadProperty> Got)[]
            {
                ("droppedProperties", actual.DroppedProperties),
                ("defaultedProperties", actual.DefaultedProperties),
                ("retypedProperties", actual.RetypedProperties),
            };
            foreach (var (name, got) in propFields)
            {
                if (want[name] == null) continue;
                Cmp(name, Show(WantKeys(want[name], "flow", "path")),
                    Show(SortedKeys(got.Select(p => string.Join(FieldSep, p.Flow ?? "", p.Path)))));
            }
        }

        /// <summary>Check a durable half the runner has just kept (corpus version
        /// 13): the schema tag and content block every half carries, then what
        /// `expect` names. Values WHOLE and in any key order (four languages
        /// hold a map four ways), spent exactly, order included.</summary>
        private static void CheckDurable(string at, JToken expected, DurableSave actual, Bundle bundle, List<string> failures)
        {
            if (actual.Schema != "storylets/durable@1")
            {
                failures.Add($"{at}: schema expected \"storylets/durable@1\", got {(actual.Schema == null ? "null" : "\"" + actual.Schema + "\"")}");
            }
            var c = actual.Content;
            if (c == null || c.Project != bundle.Content.Project || c.Version != bundle.Content.Version || c.Hash != bundle.Content.Hash)
            {
                string Shown(BundleContent b) => b == null ? "null" : $"{{project:{b.Project},version:{b.Version},hash:{b.Hash}}}";
                failures.Add($"{at}: content expected {Shown(bundle.Content)}, got {Shown(c)}");
            }
            if (!(expected is JObject want)) return;
            if (want["values"] is JObject values)
            {
                var wantShown = ShowJsonFields(values);
                var gotShown = ShowFields(actual.Values);
                if (wantShown != gotShown) failures.Add($"{at}: values expected {wantShown}, got {gotShown}");
            }
            if (want["spent"] is JArray spent)
            {
                var wantSpent = Show(spent.Select(x => x.Value<string>()));
                var gotSpent = Show(actual.Spent);
                if (wantSpent != gotSpent) failures.Add($"{at}: spent expected {wantSpent}, got {gotSpent}");
            }
        }

        /// <summary>Ops that run ON a flow, and so open one lazily. The rest -
        /// engine reads, flow management, save/load - must NOT, or a harness
        /// quietly opens "main" where the JS reference does not and `assertFlows`
        /// answers differently for no engine reason.</summary>
        private static bool NeedsFlow(string kind)
        {
            switch (kind)
            {
                case "setState":
                case "setPath":
                case "peek":
                case "deal":
                case "assertBoard":
                case "play":
                case "advanceTurns":
                case "assertOutcomes":
                case "assertOutcomeOrder":
                case "assertOutcomeFields":
                case "assertCardFields":
                case "assertCardExtensions":
                case "assertOutcomeExtensions":
                case "assertBoxExtensions":
                case "scribble":
                case "discard":
                case "assertState":
                    return true;
                default:
                    return false;
            }
        }

        // -- peek -------------------------------------------------------------------

        /// <summary>Build a session, apply setup, peek, check the ordered list -
        /// then peek AGAIN and require the identical list: a peek registers
        /// nothing and asking twice is free (schema 3.5).</summary>
        private static int RunPeek(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                try
                {
                    var bundle = BundleLoader.Parse((JObject)c["bundle"]);
                    var session = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions { Seed = SeedOf(c["seed"]), OnError = _ => { } }).OpenFlow("main");
                    if (c["setup"] is JObject setup) ApplyState(session, setup);
                    var box = c.Value<string>("box");
                    var criteria = StoryletJson.ToStringMap(c["criteria"]);
                    var n = PeekCap(c);
                    var expect = StringList(c["expect"]);

                    var failures = new List<string>();
                    var first = Ids(session.Peek(box, criteria, n).Cards);
                    if (!SameList(first, expect))
                    {
                        failures.Add($"peek: expected {Show(expect)}, got {Show(first)}");
                    }
                    var second = Ids(session.Peek(box, criteria, n).Cards);
                    if (!SameList(second, first))
                    {
                        failures.Add($"second peek diverged (a peek must register nothing): {Show(first)} then {Show(second)}");
                    }

                    if (failures.Count == 0) pass++;
                    else foreach (var f in failures) Fail("peek", name, f);
                }
                catch (Exception ex)
                {
                    Fail("peek", name, ex.Message);
                }
            }
            return pass;
        }

        // -- load ---------------------------------------------------------------------

        /// <summary>A bundle the engine must REFUSE at construction
        /// (design/project-map-contract.md 3.8): building the engine must throw,
        /// and the refusal must contain every expected string. The bundle is
        /// parsed first, as a host's would be; only the construction may
        /// refuse it. A bundle that is not an object at all (JSON null, corpus
        /// 18) is refused by the loader, with the engine's words.</summary>
        private static int RunLoad(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                try
                {
                    string error = null;
                    try
                    {
                        var bundle = BundleLoader.Parse(c["bundle"]);
                        new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions { Seed = 0 });
                    }
                    catch (StoryletError ex)
                    {
                        error = ex.Message;
                    }
                    var failures = new List<string>();
                    if (error == null)
                    {
                        failures.Add("expected the engine to refuse the bundle at construction, it was accepted");
                    }
                    else
                    {
                        foreach (var want in StringList(c["expectRefused"]))
                        {
                            if (!error.Contains(want)) failures.Add($"expected the refusal to name \"{want}\", got \"{error}\"");
                        }
                    }
                    if (failures.Count == 0) pass++;
                    else foreach (var f in failures) Fail("load", name, f);
                }
                catch (Exception ex)
                {
                    Fail("load", name, ex.Message);
                }
            }
            return pass;
        }

        // -- the bundle inspector (design/engine-runtimes.md 2, piece 6) --------------

        /// <summary>describeBundle is a bundle-level API with no corpus family of
        /// its own (it reports the bundle's declared shape, not dealing
        /// behaviour). This check holds it to the one contract that could
        /// silently drift: the criteria surface it advertises must be the
        /// criteria Peek() accepts, and its property scopes must be the static
        /// twin of the session's ListProperties() - same names, same order. Run
        /// over the first peek case's bundle.</summary>
        /// <summary>The project map through DescribeBundle
        /// (design/project-map-contract.md 3.7), the port of the JS runtime's
        /// "describeBundle and the project map" tests. Not in the corpus:
        /// DescribeBundle is session-less and each runtime pins it in its own
        /// checks. Built in the shape of the conformance PROJECT SCAFFOLD: group
        /// "district", zones "quay" and "hill", each declaring `danger` (per flow)
        /// and `alarm` (shared); "box" on the map, "other" not. The geometry is
        /// INERT, so the same bundle is also run with it to prove a session over
        /// it still deals.</summary>
        private static int RunDescribeMaps()
        {
            const string json = @"{
                ""schema"": ""storylets/bundle@1"",
                ""content"": { ""project"": ""p"", ""version"": ""1"", ""hash"": """" },
                ""metadata"": ""full"",
                ""settings"": { ""playAdvancesTurns"": 1 },
                ""world"": { ""properties"": [] },
                ""story"": { ""properties"": [] },
                ""boxes"": [{
                    ""id"": ""b_x"", ""gameId"": ""box"", ""ranking"": { ""specificity"": true }, ""usesMap"": true,
                    ""fields"": [], ""properties"": [],
                    ""tagGroups"": [{ ""id"": ""d_zone"", ""gameId"": ""zone"", ""tags"": [
                        { ""id"": ""v_docks"", ""gameId"": ""docks"" }, { ""id"": ""v_market"", ""gameId"": ""market"" }] }],
                    ""decks"": [{ ""id"": ""k_main"", ""gameId"": ""main"", ""properties"": [], ""cards"": [
                        { ""id"": ""c_q"", ""gameId"": ""q"", ""redraw"": ""always"", ""tags"": { ""d_district"": [""v_quay""] }, ""outcomes"": [] }] }],
                    ""handTemplates"": [{ ""id"": ""t_npc"", ""gameId"": ""npc"", ""chooses"": [""d_district""], ""slots"": 1,
                        ""properties"": [{ ""name"": ""zone"", ""type"": ""string"", ""default"": ""quay"" }] }],
                    ""hands"": [{ ""id"": ""h_elder"", ""gameId"": ""elder"", ""template"": ""t_npc"",
                        ""chosen"": { ""d_district"": ""@hand.zone"" } }]
                }, {
                    ""id"": ""b_y"", ""gameId"": ""other"", ""ranking"": { ""specificity"": true },
                    ""fields"": [], ""properties"": [],
                    ""tagGroups"": [
                        { ""id"": ""d_weather_y"", ""gameId"": ""weather"", ""tags"": [{ ""id"": ""v_rain_y"", ""gameId"": ""rain"" }] },
                        { ""id"": ""d_zone_y"", ""gameId"": ""zone"", ""tags"": [{ ""id"": ""v_docks_y"", ""gameId"": ""docks"" }] }],
                    ""decks"": [{ ""id"": ""k_ymain"", ""gameId"": ""ymain"", ""properties"": [], ""cards"": [
                        { ""id"": ""c_y"", ""gameId"": ""y"", ""redraw"": ""always"", ""outcomes"": [] }] }],
                    ""handTemplates"": [], ""hands"": []
                }],
                ""map"": { ""group"": { ""id"": ""d_district"", ""gameId"": ""district"", ""tags"": [
                    { ""id"": ""v_quay"", ""gameId"": ""quay"", ""properties"": [
                        { ""name"": ""danger"", ""type"": ""number"", ""default"": 0 },
                        { ""name"": ""alarm"", ""type"": ""number"", ""default"": 0, ""shared"": true }] },
                    { ""id"": ""v_hill"", ""gameId"": ""hill"", ""properties"": [
                        { ""name"": ""danger"", ""type"": ""number"", ""default"": 0 },
                        { ""name"": ""alarm"", ""type"": ""number"", ""default"": 0, ""shared"": true }] }] } }
            }";
            const string geometry = @"{
                ""zones"": [{ ""tag"": ""quay"", ""polygon"": [
                    { ""x"": 0, ""y"": 0 }, { ""x"": 4, ""y"": 0 }, { ""x"": 4, ""y"": 3 }] }],
                ""backgrounds"": [{ ""file"": ""assets/plan.png"",
                    ""x"": 1, ""y"": 2, ""width"": 8, ""height"": 6, ""opacity"": 0.6 }],
                ""sites"": { ""box"": [{ ""hand"": ""elder"", ""x"": 5, ""y"": 6 }] }
            }";
            bool Check(bool ok, string what)
            {
                if (!ok) Fail("describe", "maps", what);
                return ok;
            }
            try
            {
                // A bundle with no map reports none, and no box on one.
                var plainJson = JObject.Parse(json);
                plainJson.Remove("map");
                ((JObject)plainJson["boxes"][0]).Remove("usesMap");
                var plain = BundleLoader.Parse(plainJson);
                plain.Boxes[0].HandTemplates.Clear();
                plain.Boxes[0].Hands.Clear();
                plain.Boxes[0].Decks[0].Cards.Clear();
                var dPlain = BundleInspector.DescribeBundle(plain);
                if (!Check(dPlain.Map == null && !dPlain.Boxes[0].UsesMap, "a bundle without a map reports one")) return 0;

                var bundle = BundleLoader.Parse(json);
                if (!Check(bundle.Map?.Group?.Id == "d_district" && bundle.Map.Geometry == null, "the map's group did not parse")) return 0;
                if (!Check(bundle.Boxes[0].UsesMap && !bundle.Boxes[1].UsesMap, "usesMap did not parse")) return 0;
                var d = BundleInspector.DescribeBundle(bundle);
                // The opted-in box is marked, and its tagGroups are its OWN: the
                // map's group is reported once, in the map summary.
                if (!Check(d.Boxes[0].UsesMap && !d.Boxes[1].UsesMap, "the opted-in box is not marked")) return 0;
                if (!Check(SameList(d.Boxes[0].TagGroups.Select(g => g.GameId).ToList(), new List<string> { "zone" }),
                    "a box's tagGroups took in the map's group")) return 0;
                // The scaffold's `zone` in each box, `weather` in the other, and
                // the project group counted ONCE however many boxes use it.
                if (!Check(d.Totals.TagGroups == 4, $"totals.tagGroups is {d.Totals.TagGroups}, not 4")) return 0;
                var m = d.Map;
                if (!Check(m != null && m.Group == "district" && SameList(m.Tags, new List<string> { "quay", "hill" })
                    && SameList(m.Boxes, new List<string> { "box" }) && m.Zones == 0 && m.Backgrounds == 0 && m.Sites.Count == 0,
                    "the map summary is wrong without geometry")) return 0;
                // Each zone's properties once, as a tag scope with a group and no box.
                var zones = d.Properties.Where(p => p.Group == "district").ToList();
                if (!Check(zones.Count == 2 && zones[0].Scope == PropertyScopeKinds.Tag && zones[0].Owner == "quay"
                    && zones[1].Owner == "hill" && zones.All(z => z.Box == null)
                    && SameList(zones[0].Properties.Select(p => p.Name).ToList(), new List<string> { "danger", "alarm" }),
                    "the zones' property scopes are wrong")) return 0;
                // A movable hole naming the map's group is reported, not skipped.
                var elder = d.Hands.Find(h => h.GameId == "elder");
                if (!Check(elder != null && elder.Movable.Count == 1 && elder.Movable[0].Group == "district"
                    && elder.Movable[0].From == "@hand.zone", "the hole naming the map's group was lost")) return 0;

                // The static twin still matches the live examiner: one zone, one
                // row each. Compared as sets of rows, because the examiner lists
                // a scope's shared half apart from its per-flow half, and the
                // zones declare one of each.
                var session = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions()).OpenFlow("main");
                var declared = d.Properties.SelectMany(sc => sc.Properties).Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToList();
                var live = session.ListProperties().Select(r => r.Name).OrderBy(n => n, StringComparer.Ordinal).ToList();
                if (!Check(SameList(declared, live), $"declared properties {Show(declared)} disagree with ListProperties {Show(live)}")) return 0;
                // The opted-in box names the map's group in peek criteria; the
                // other box does not see it.
                var criteria = new OrderedMap<string, string>();
                criteria.Set("district", "quay");
                if (!Check(SameList(Ids(session.Peek("box", criteria).Cards), new List<string> { "c_q" }), "peek on the map's group in the opted-in box")) return 0;
                bool refused = false;
                try { session.Peek("other", criteria); }
                catch (StoryletError) { refused = true; }
                if (!Check(refused, "a box not on the map named the map's group")) return 0;

                // The geometry: parsed, counted, and IGNORED.
                var withJson = JObject.Parse(json);
                ((JObject)withJson["map"])["geometry"] = JObject.Parse(geometry);
                var withGeometry = BundleLoader.Parse(withJson);
                var g = withGeometry.Map.Geometry;
                if (!Check(g != null && g.Zones.Count == 1 && g.Zones[0].Polygon.Count == 3
                    && g.Zones[0].Polygon[2].X == 4 && g.Zones[0].Polygon[2].Y == 3, "the polygon did not survive the parse")) return 0;
                if (!Check(g.Backgrounds.Count == 1 && g.Backgrounds[0].File == "assets/plan.png" && g.Backgrounds[0].Opacity == 0.6,
                    "the picture did not survive the parse")) return 0;
                // The placed hands (design/engine-server.md 4.3), per box: a
                // position is content in a physical experience.
                var sites = g.Sites.GetOrDefault("box");
                if (!Check(g.Sites.Count == 1 && sites != null && sites.Count == 1 && sites[0].Hand == "elder"
                    && sites[0].X == 5 && sites[0].Y == 6, "the sites did not survive the parse")) return 0;
                var mg = BundleInspector.DescribeBundle(withGeometry).Map;
                if (!Check(mg.Zones == 1 && mg.Backgrounds == 1 && mg.Sites.Count == 1 && mg.Sites.GetOrDefault("box") == 1,
                    "the description does not count the geometry")) return 0;
                // And a session over it still deals: inert means inert.
                var withSession = new StoryletStudio.StoryletEngine.Engine(withGeometry, new EngineOptions()).OpenFlow("main");
                if (!Check(SameList(Ids(withSession.Peek("box", criteria).Cards), new List<string> { "c_q" }), "the geometry changed a deal")) return 0;
                return 1;
            }
            catch (Exception ex)
            {
                Fail("describe", "maps", ex.Message);
                return 0;
            }
        }

        /// <summary>Ruling F (engine review 2026-10): trace handlers fire once
        /// each, from a snapshot. Host API, so a check here rather than a corpus
        /// case, the same three questions on the flow's tap and the engine's:
        /// the same handler subscribed twice is called once (and either
        /// unsubscribe removes it); a handler subscribed DURING an event first
        /// hears the next one; a handler unsubscribed during an event still
        /// hears that one, and no more.</summary>
        private static int RunTraceHandlers(JArray peekCases)
        {
            var failures = new List<string>();
            try
            {
                var bundle = BundleLoader.Parse((JObject)peekCases[0]["bundle"]);
                var engine = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions { Seed = 0 });
                var flow = engine.OpenFlow("main");
                var box = flow.ListBoxes()[0].GameId;

                // The flow's tap.
                int twice = 0;
                Action<TraceEvent> counted = e => twice++;
                flow.SubscribeTrace(counted);
                var off = flow.SubscribeTrace(counted);
                flow.AdvanceTurns(box);
                if (twice != 1) failures.Add($"flow: a handler subscribed twice was called {twice} times for one event");
                off();
                flow.AdvanceTurns(box);
                if (twice != 1) failures.Add("flow: the handler still heard events after its unsubscribe");

                int late = 0, leaving = 0;
                Action unsubscribeLeaving = null;
                bool joined = false;
                Action<TraceEvent> lateHandler = e => late++;
                flow.SubscribeTrace(e =>
                {
                    if (!joined) { joined = true; flow.SubscribeTrace(lateHandler); }
                    unsubscribeLeaving?.Invoke();
                });
                unsubscribeLeaving = flow.SubscribeTrace(e => leaving++);
                flow.AdvanceTurns(box);
                if (late != 0) failures.Add("flow: a handler subscribed during an event heard that event");
                if (leaving != 1) failures.Add($"flow: a handler unsubscribed during an event heard it {leaving} times, expected 1");
                flow.AdvanceTurns(box);
                if (late != 1) failures.Add($"flow: a handler subscribed during an event heard the next {late} times, expected 1");
                if (leaving != 1) failures.Add("flow: a handler unsubscribed during an event heard the next one");

                // The engine's tap.
                int engineTwice = 0;
                Action<string, TraceEvent> engineCounted = (id, e) => engineTwice++;
                engine.SubscribeTrace(engineCounted);
                var engineOff = engine.SubscribeTrace(engineCounted);
                flow.AdvanceTurns(box);
                if (engineTwice != 1) failures.Add($"engine: a handler subscribed twice was called {engineTwice} times for one event");
                engineOff();
                int engineLate = 0;
                bool engineJoined = false;
                engine.SubscribeTrace((id, e) =>
                {
                    if (!engineJoined) { engineJoined = true; engine.SubscribeTrace((i2, e2) => engineLate++); }
                });
                flow.AdvanceTurns(box);
                if (engineTwice != 1) failures.Add("engine: the handler still heard events after its unsubscribe");
                if (engineLate != 0) failures.Add("engine: a handler subscribed during an event heard that event");
                flow.AdvanceTurns(box);
                if (engineLate != 1) failures.Add($"engine: a handler subscribed during an event heard the next {engineLate} times, expected 1");
            }
            catch (Exception ex)
            {
                failures.Add(ex.Message);
            }
            foreach (var f in failures) Fail("trace handlers", "ruling F", f);
            return failures.Count == 0 ? 1 : 0;
        }

        /// <summary>A deal reuses its working state from the last one (the
        /// allocation pass, 2026-10-28), so a peek a trace handler or OnError
        /// makes from INSIDE a deal must not touch the outer deal's: thirty
        /// deals of every scripted bundle, with a handler and OnError that peek
        /// every box on each event and error, deal exactly as thirty without
        /// them (a peek draws nothing).</summary>
        private static int RunReentrantDeals(JArray scripted)
        {
            var failures = new List<string>();
            foreach (var c in scripted)
            {
                var name = c.Value<string>("name");
                try
                {
                    var bundle = BundleLoader.Parse((JObject)c["bundle"]);
                    string Deals(bool meddle)
                    {
                        Flow flow = null;
                        bool inside = false;
                        void PeekAll()
                        {
                            if (inside || flow == null) return;
                            inside = true;
                            try { foreach (var box in bundle.Boxes) flow.Peek(box.Id); }
                            catch (StoryletError) { }
                            finally { inside = false; }
                        }
                        var engine = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions
                        {
                            Seed = 3,
                            OnError = e => { if (meddle) PeekAll(); },
                        });
                        flow = engine.OpenFlow("main");
                        if (meddle) flow.SubscribeTrace(e => PeekAll());
                        var dealt = new System.Text.StringBuilder();
                        for (int i = 0; i < 30; i++)
                        {
                            foreach (var pair in flow.DealMany())
                            {
                                dealt.Append(pair.Key).Append(':');
                                foreach (var card in pair.Value) dealt.Append(card.Id).Append(',');
                                dealt.Append(';');
                            }
                            foreach (var box in bundle.Boxes) flow.AdvanceTurns(box.Id);
                        }
                        return dealt.ToString();
                    }
                    if (Deals(false) != Deals(true)) failures.Add($"{name}: peeking from inside a deal changed what it dealt");
                }
                catch (StoryletError) { }   // a bundle the engine refuses: the load family's
                catch (Exception ex) { failures.Add($"{name}: {ex.Message}"); }
            }
            foreach (var f in failures) Fail("re-entrant deals", "scratch", f);
            return failures.Count == 0 ? 1 : 0;
        }

        private static int RunDescribe(JArray cases)
        {
            if (cases.Count == 0) return 0;
            var c = (JObject)cases[0];
            var name = "describeBundle over " + c.Value<string>("name");
            try
            {
                var bundle = BundleLoader.Parse((JObject)c["bundle"]);
                var d = BundleInspector.DescribeBundle(bundle);
                var session = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions()).OpenFlow("main");

                if (d.Identity.Schema != bundle.Schema || !Model.BUNDLE_SCHEMAS.Contains(d.Identity.Schema))
                {
                    Fail("describe", name, $"Identity.Schema is {d.Identity.Schema}");
                }
                if (d.Totals.Boxes != bundle.Boxes.Count)
                {
                    Fail("describe", name, "Totals.Boxes disagrees with the bundle");
                }
                // Every advertised criteria pair is a peek the session accepts.
                foreach (var box in d.Boxes)
                {
                    foreach (var group in box.TagGroups)
                    {
                        foreach (var tag in group.Tags)
                        {
                            var criteria = new OrderedMap<string, string>();
                            criteria.Set(group.GameId, tag);
                            try
                            {
                                session.Peek(box.GameId, criteria);
                            }
                            catch (Exception ex)
                            {
                                Fail("describe", name,
                                    $"advertised criteria {group.GameId}={tag} rejected by Peek: {ex.Message}");
                            }
                        }
                    }
                }
                // The declared surface, flattened, equals the live examiner rows.
                var declared = d.Properties.SelectMany(s => s.Properties).Select(p => p.Name).ToList();
                var live = session.ListProperties().Select(r => r.Name).ToList();
                if (!SameList(declared, live))
                {
                    Fail("describe", name,
                        $"declared properties {Show(declared)} disagree with ListProperties {Show(live)}");
                }
                return 1;
            }
            catch (Exception ex)
            {
                Fail("describe", name, ex.Message);
                return 0;
            }
        }

        /// <summary>A case's host scope (corpus 23): get and set by name over
        /// a store, no rule of its own.</summary>
        sealed class MapScope : IHostScope
        {
            public readonly Dictionary<string, ExprValue> Values = new Dictionary<string, ExprValue>();
            public ExprValue Get(string name) => Values.TryGetValue(name, out var v) ? v : null;
            public bool CanSet => true;
            public void Set(string name, ExprValue value) { Values[name] = value; }
        }

        /// <summary>The set-up reports the FIRST engine made, against the
        /// case's expectSetupErrors, in any order: each one's node exactly, and
        /// a message its message must contain, matched as written (the corpus
        /// leaves out the option's name, which each runtime spells its own
        /// way).</summary>
        static List<string> CheckSetupErrors(JArray expected, List<(string Node, string Message)> reported)
        {
            var want = new List<(string Node, string Message)>();
            if (expected != null)
            {
                foreach (JObject e in expected) want.Add((e.Value<string>("node"), e.Value<string>("message")));
            }
            want.Sort((a, b) => string.CompareOrdinal(a.Node, b.Node));
            var got = new List<(string Node, string Message)>(reported);
            got.Sort((a, b) => string.CompareOrdinal(a.Node, b.Node));
            bool Matches((string Node, string Message) g, (string Node, string Message) w) =>
                g.Node == w.Node && g.Message.Contains(w.Message);
            var ok = got.Count == want.Count;
            for (int i = 0; ok && i < want.Count; i++) ok = Matches(got[i], want[i]);
            if (ok) return new List<string>();
            string ShowSetup(List<(string Node, string Message)> xs) => "[" + string.Join(", ", xs.Select(x => $"{{node:{x.Node}, message:{x.Message}}}")) + "]";
            return new List<string> { $"setup: OnError expected {ShowSetup(want)}, got {ShowSetup(got)}" };
        }

        sealed class RecordingWorld : IHostScope
        {
            public readonly Dictionary<string, ExprValue> Values = new Dictionary<string, ExprValue>();
            public readonly List<string> Sets = new List<string>();
            public ExprValue Get(string name) => Values.TryGetValue(name, out var v) ? v : null;
            public bool CanSet => true;
            public void Set(string name, ExprValue value) { Sets.Add(name); Values[name] = value; }
        }

        static List<string> RunReadOnlyWorldProbe(JObject bundleJson)
        {
            var failures = new List<string>();
            var world = new RecordingWorld();
            world.Values["clock"] = ExprValue.Num(0);
            world.Values["mood"] = ExprValue.Num(0);
            var bundle = BundleLoader.Parse(bundleJson);
            var flow = new StoryletStudio.StoryletEngine.Engine(bundle, new EngineOptions { Seed = 0, HostScopes = new Dictionary<string, IHostScope> { ["world"] = world } }).OpenFlow("main");
            flow.Deal("h_q");
            try { flow.Play("c_tick", "tick", "h_q"); failures.Add("bound-world probe: the story wrote a read-only @world value and was not refused"); }
            catch (StoryletError ex) { if (!ex.Message.Contains("is read-only")) failures.Add("bound-world probe: refused, but not as read-only: " + ex.Message); }
            if (world.Sets.Count != 0) failures.Add("bound-world probe: the host's Set was called for a read-only write: " + string.Join(",", world.Sets));
            try { flow.Play("c_cheer", "cheer", "h_q"); } catch (StoryletError ex) { failures.Add("bound-world probe: a writable property was refused: " + ex.Message); }
            if (world.Sets.Count != 1 || world.Sets[0] != "mood") failures.Add("bound-world probe: expected the host's Set once, for mood; got " + string.Join(",", world.Sets));
            return failures;
        }

        /// <summary>The loader's OWN declarations, straight into a kernel bag: a
        /// `writable: false` world property refuses a story write, takes a host one,
        /// and still reports itself read-only to an examiner. Hand-built
        /// ScopeDeclarations (the expr corpus's old registry family, whose cases are
        /// the registry corpus now) never reached this, and until
        /// 2026-09-05 PropertyDecl.Writable SHADOWED ScopeDeclaration.Writable: the
        /// loader filled one field, the bag read the other, and Unity's bag refused
        /// nothing at all.</summary>
        static List<string> RunLoadedDeclWritable(JObject bundleJson)
        {
            var failures = new List<string>();
            var bundle = BundleLoader.Parse(bundleJson);
            var bag = new PropertyBag(Model.HostScopeDecls(bundle, "world"), n => n, "world.");
            // A kernel bag, called directly, refuses with the kernel's own RegistryError (the
            // engine rethrows it as a StoryletError; a game calling the kernel sees it as is).
            try
            {
                bag.Set("clock", ExprValue.Num(1));
                failures.Add("loaded-decl bag: a writable: false declaration took a plain write");
            }
            catch (RegistryError ex)
            {
                if (!ex.Message.Contains("is read-only")) failures.Add("loaded-decl bag: refused, but not as read-only: " + ex.Message);
            }
            if (bag.Get("clock").AsNumber != 0) failures.Add("loaded-decl bag: the refused write landed anyway");
            try
            {
                bag.Set("clock", ExprValue.Num(5), host: true);
            }
            catch (RegistryError ex)
            {
                failures.Add("loaded-decl bag: the HOST's write was refused: " + ex.Message);
            }
            if (bag.Get("clock").AsNumber != 5) failures.Add("loaded-decl bag: the host's write did not land");
            var row = bag.Rows().Find(r => r.Name == "clock");
            if (row == null) failures.Add("loaded-decl bag: no examiner row for clock");
            else if (row.Writable) failures.Add("loaded-decl bag: the examiner row lost the declaration's writable: false");
            return failures;
        }

        /// <summary>The SELF-BACKED @world, examined: no corpus op reads an examiner
        /// row, so the half the Patter brief called the point of the flag - the
        /// declaration still showing as read-only after the game has written it - is
        /// asserted here, and in the other three runtimes' harnesses.</summary>
        static List<string> RunSelfWorldExaminer(JObject bundleJson)
        {
            var failures = new List<string>();
            var engine = new StoryletStudio.StoryletEngine.Engine(BundleLoader.Parse(bundleJson), new EngineOptions { Seed = 0 });
            Func<string, PropertyRow> row = path => engine.ListProperties().Find(r => r.Path == path);
            if (row("world.clock") == null) { failures.Add("self-backed examiner: no row for world.clock"); return failures; }
            if (row("world.clock").Writable) failures.Add("self-backed examiner: world.clock did not report writable: false");
            if (!row("world.mood").Writable) failures.Add("self-backed examiner: world.mood reported read-only");
            try { engine.SetProperty("world.clock", ExprValue.Num(5)); }
            catch (StoryletError ex) { failures.Add("self-backed examiner: the game's own SetProperty was refused: " + ex.Message); }
            if (engine.GetProperty("world.clock").AsNumber != 5) failures.Add("self-backed examiner: the host's write did not land");
            if (row("world.clock").Writable) failures.Add("self-backed examiner: a host write made the declaration writable");
            return failures;
        }

        // -- scripted -----------------------------------------------------------------

        /// <summary>Hand id -> gameId (the board keys by gameId; scripts speak ids).</summary>
        private static Dictionary<string, string> HandGameIds(Bundle bundle)
        {
            var names = new Dictionary<string, string>();
            foreach (var box in bundle.Boxes)
            {
                foreach (var hand in box.Hands) names[hand.Id] = Model.EffectiveGameId(hand);
            }
            return names;
        }

        /// <summary>Execute the ops in order; every expect must match exactly,
        /// expectError ops must fail without side effects.</summary>
        private static int RunScripted(JArray cases)
        {
            int pass = 0;
            foreach (var c in cases.Cast<JObject>())
            {
                var name = c.Value<string>("name");
                try
                {
                    var failures = RunScriptedCase(c);
                    if (failures.Count == 0) pass++;
                    else foreach (var f in failures) Fail("scripted", name, f);
                }
                catch (Exception ex)
                {
                    Fail("scripted", name, ex.Message);
                }
            }
            return pass;
        }

        private static List<string> RunScriptedCase(JObject c)
        {
            var failures = new List<string>();
            var bundle = BundleLoader.Parse((JObject)c["bundle"]);
            var bundleB = c["bundleB"] is JObject bb ? BundleLoader.Parse(bb) : null;
            var seed = SeedOf(c["seed"]);
            // What the engine reported to its OnError (corpus 18), as nodes:
            // every engine this case builds reports here, and the sink is
            // emptied before each op, as the reference runner's is.
            var playErrors = new List<string>();
            // Set-up reports (corpus 23), apart from a deal's condition errors.
            var setupErrors = new List<(string Node, string Message)>();
            // The case's host scopes (corpus 23): a plain resolver per token
            // over a store kept for the whole case, shared by every engine it
            // makes. The token is passed exactly as written.
            Dictionary<string, IHostScope> hostScopes = null;
            if (c["hostScopes"] is JObject hostJson)
            {
                hostScopes = new Dictionary<string, IHostScope>();
                foreach (var pair in hostJson)
                {
                    var store = new MapScope();
                    foreach (var value in (JObject)pair.Value) store.Values[value.Key] = StoryletJson.ToValue(value.Value);
                    hostScopes[pair.Key] = store;
                }
            }
            EngineOptions Options() => new EngineOptions
            {
                Seed = seed,
                HostScopes = hostScopes,
                OnError = e => { if (e.Kind == "setup") setupErrors.Add((e.Node, e.Message)); else playErrors.Add(e.Node); },
            };
            var engine = new StoryletStudio.StoryletEngine.Engine(bundle, Options());
            failures.AddRange(CheckSetupErrors(c["expectSetupErrors"] as JArray, setupErrors));
            // The bundle the engine runs now: a kept durable half must carry its
            // content.
            var running = bundle;
            // Flow handles as the SCRIPT knows them: kept across closeFlow so a
            // later op on a closed name exercises the inert handle, never a
            // quiet re-open.
            var handles = new Dictionary<string, Flow>();
            // Verdicts from the deal or peek an op just ran, card id -> verdict,
            // taken from the trace because that is the only place the REASON
            // lives: a board read says a card is absent, never why, and
            // "claimed" against "claimed-elsewhere" is exactly the distinction
            // it cannot make. A deal fires one event per hand, so the sink
            // accumulates across them; subscribing also switches tracing on.
            var verdicts = new Dictionary<string, string>();
            // What the ask SAID, as opposed to what it dealt. A hole filled
            // from a property that names no tag deals a wildcard hand (4.6),
            // which is indistinguishable on a board read from a hole that was
            // never movable: the diagnostic is where the difference lives.
            var diagnostics = new List<string>();
            // The two events nothing else can reach, rendered by the shared rule
            // (the corpus's ScriptOp.expectTrace): "evict.hand", "evict.card"
            // and "play.card" are gameIds from 4.4 on, and this is what says so.
            var traces = new List<string>();
            // Parked flow blobs, by the name they were parked under. Held OUTSIDE
            // the engine on purpose: a park survives a content swap, which is the
            // case that makes a resume interesting.
            var parked = new Dictionary<string, FlowSave>();
            // Durable halves (corpus version 13), held outside the engine for the
            // reason a parked blob is: a pocket and an installation's memory
            // outlive the run. Each is kept as the JSON layer gives it back, as a
            // game keeps one between runs, so every kept half also holds the wire
            // shape to the engine's own.
            var pockets = new Dictionary<string, DurableSave>();
            DurableSave memory = null;
            DurableSave Keep(string at, JToken expected, DurableSave actual)
            {
                CheckDurable(at, expected, actual, running, failures);
                var text = StoryletSave.ToJson(actual).ToString(Formatting.None);
                var kept = StoryletSave.DurableFromJson(JObject.Parse(text));
                var again = StoryletSave.ToJson(kept).ToString(Formatting.None);
                if (again != text) failures.Add($"{at}: the durable half does not survive JSON: {text} came back as {again}");
                return kept;
            }
            Flow Watch(Flow f)
            {
                f.SubscribeTrace(e =>
                {
                    if (e is DiagnosticEvent dg) { diagnostics.Add(dg.Message); return; }
                    if (e is EvictEvent ev) { traces.Add($"evict {ev.Hand} {ev.Card} {ev.Reason}"); return; }
                    if (e is DiscardEvent dc) { traces.Add($"discard {dc.Hand} {dc.Card}"); return; }
                    if (e is PlayEvent pl) { traces.Add(pl.Outcome == "" ? $"play {pl.Card}" : $"play {pl.Card} {pl.Outcome}"); return; }
                    if (e is WriteEvent wr) { traces.Add($"write {wr.Target} {wr.Path}"); return; }
                    List<TraceCard> cards = null;
                    if (e is DealEvent d) cards = d.Cards;
                    else if (e is PeekEvent pk) cards = pk.Cards;
                    if (cards == null) return;
                    foreach (var card in cards) verdicts[card.Id] = Flow.VerdictWire(card.Verdict);
                });
                return f;
            }
            Flow FlowOf(JObject o)
            {
                var flowName = o.Value<string>("flow") ?? "main";
                if (!handles.TryGetValue(flowName, out var f))
                {
                    f = Watch(engine.OpenFlow(flowName));
                    handles[flowName] = f;
                }
                return f;
            }
            void CheckVerdicts(string at, JObject o)
            {
                if (!(o["expectVerdicts"] is JObject expected)) return;
                foreach (var pair in expected)
                {
                    var want = pair.Value.Value<string>();
                    var got = verdicts.TryGetValue(pair.Key, out var v) ? v : null;
                    if (got != want)
                    {
                        failures.Add($"{at}: verdict for {pair.Key} expected \"{want}\", got {(got == null ? "no verdict" : $"\"{got}\"")}");
                    }
                }
            }
            void CheckDiagnostic(string at, JObject o)
            {
                var want = o.Value<string>("expectDiagnostic");
                if (want == null) return;
                if (!diagnostics.Exists(m => m.Contains(want)))
                {
                    failures.Add($"{at}: expected a diagnostic containing \"{want}\", got {(diagnostics.Count == 0 ? "none" : Show(diagnostics))}");
                }
            }
            // Every string listed must appear among the events the op emitted.
            // What it pins is IDENTITY: three of those four segments were
            // internal ids until 4.4, so the cheapest assertion that can tell
            // one form from the other is the whole requirement.
            void CheckTrace(string at, JObject o)
            {
                if (!(o["expectTrace"] is JArray expected)) return;
                foreach (var want in expected.Select(t => t.Value<string>()))
                {
                    if (!traces.Contains(want))
                    {
                        failures.Add($"{at}: expected the trace to carry \"{want}\", got {(traces.Count == 0 ? "no deal-time events" : Show(traces))}");
                    }
                }
            }
            // A write the corpus expects to be REFUSED, through the channel an
            // unknown owner segment already uses: every string listed must
            // appear in what the refusal said. An ambiguous short-form value
            // address is the case that needs it - two boxes naming one tag -
            // and what is listed is the qualified addresses it offers instead.
            void CheckRefused(string at, JObject o, string error)
            {
                if (!(o["expectRefused"] is JArray expected))
                {
                    if (error != null) failures.Add($"{at}: unexpected error: {error}");
                    return;
                }
                if (error == null)
                {
                    failures.Add($"{at}: expected the write to be refused, it was accepted");
                    return;
                }
                foreach (var want in expected.Select(t => t.Value<string>()))
                {
                    if (!error.Contains(want))
                    {
                        failures.Add($"{at}: expected the refusal to name \"{want}\", got \"{error}\"");
                    }
                }
            }
            // The reference runner's `collect`: every sink an op's assertions
            // read is emptied before the op runs, so nothing an earlier op said
            // can satisfy this one's expectation.
            void Collect()
            {
                verdicts.Clear();
                diagnostics.Clear();
                traces.Clear();
            }
            var names = HandGameIds(bundle);

            var script = (JArray)c["script"];
            for (int index = 0; index < script.Count; index++)
            {
                var op = (JObject)script[index];
                var kind = op.Value<string>("op");
                var at = $"op {index} ({kind})";
                playErrors.Clear();
                var session = NeedsFlow(kind) ? FlowOf(op) : null;
                switch (kind)
                {
                    // Corpus 25: one host write by its raw path (Patter's `@gold`), on the
                    // flow or, with `engine`, on the engine.
                    case "setPath":
                        if (op.Value<bool?>("engine") == true) engine.SetProperty(op.Value<string>("path"), StoryletJson.ToValue(op["value"]));
                        else session.SetProperty(op.Value<string>("path"), StoryletJson.ToValue(op["value"]));
                        break;

                    case "setState":
                    {
                        Collect();
                        string writeError = null;
                        try
                        {
                            ApplyState(session, op);
                        }
                        catch (Exception ex)
                        {
                            writeError = ex.Message;
                        }
                        CheckDiagnostic(at, op);
                        CheckRefused(at, op, writeError);
                        break;
                    }

                    case "peek":
                    {
                        List<string> ids = null;
                        string peekError = null;
                        Collect();
                        try
                        {
                            var list = session.Peek(op.Value<string>("box") ?? "box",
                                StoryletJson.ToStringMap(op["criteria"]), PeekCap(op));
                            ids = Ids(list.Cards);
                        }
                        catch (Exception ex)
                        {
                            peekError = ex.Message;
                        }
                        CheckVerdicts(at, op);
                        var expectPeekError = op.Value<bool?>("expectError") ?? false;
                        if (expectPeekError && peekError == null)
                        {
                            failures.Add($"{at}: expected an error, peek returned {Show(ids)}");
                        }
                        if (!expectPeekError && peekError != null)
                        {
                            failures.Add($"{at}: unexpected error: {peekError}");
                        }
                        var expect = StringList(op["expect"]);
                        if (expect != null && ids != null && !SameList(ids, expect))
                        {
                            failures.Add($"{at}: expected {Show(expect)}, got {Show(ids)}");
                        }
                        break;
                    }

                    case "deal":
                    {
                        Collect();
                        var dealt = session.DealMany(StringList(op["hands"]));
                        CheckVerdicts(at, op);
                        CheckDiagnostic(at, op);
                        CheckTrace(at, op);
                        if (op["expectPlayErrors"] is JArray expectPlayErrors)
                        {
                            var reported = playErrors.Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
                            var wanted = StringList(expectPlayErrors);
                            if (!SameList(reported, wanted))
                            {
                                failures.Add($"{at}: onError expected {Show(wanted)}, got {Show(reported)}");
                            }
                        }
                        if (op["expectBoard"] is JObject expectBoard)
                        {
                            foreach (var pair in expectBoard)
                            {
                                var board = session.Board();
                                var key = names.TryGetValue(pair.Key, out var mapped) ? mapped : pair.Key;
                                var actual = Ids(board.GetOrDefault(key) ?? new List<DealtCard>());
                                var expected = StringList(pair.Value);
                                if (!SameList(actual, expected))
                                {
                                    failures.Add($"{at}: board[{pair.Key}] expected {Show(expected)}, got {Show(actual)}");
                                }
                            }
                        }
                        if (op["expectDealt"] is JObject expectDealt)
                        {
                            // The dealt slice holds exactly the hands this call
                            // dealt: the key set must match, not merely include.
                            var expectedKeys = expectDealt.Properties()
                                .Select(p => names.TryGetValue(p.Name, out var mapped) ? mapped : p.Name)
                                .OrderBy(k => k, StringComparer.Ordinal).ToList();
                            var actualKeys = dealt.Keys.OrderBy(k => k, StringComparer.Ordinal).ToList();
                            if (!SameList(actualKeys, expectedKeys))
                            {
                                failures.Add($"{at}: dealt hands expected {Show(expectedKeys)}, got {Show(actualKeys)}");
                            }
                            foreach (var pair in expectDealt)
                            {
                                var key = names.TryGetValue(pair.Key, out var mapped) ? mapped : pair.Key;
                                var actual = Ids(dealt.GetOrDefault(key) ?? new List<DealtCard>());
                                var expected = StringList(pair.Value);
                                if (!SameList(actual, expected))
                                {
                                    failures.Add($"{at}: dealt[{pair.Key}] expected {Show(expected)}, got {Show(actual)}");
                                }
                            }
                        }
                        break;
                    }

                    case "assertBoard":
                    {
                        var boxRef = op.Value<string>("box");
                        OrderedMap<string, List<DealtCard>> board = null;
                        string boardError = null;
                        try
                        {
                            board = boxRef == null ? session.Board() : session.Board(boxRef);
                        }
                        catch (Exception ex)
                        {
                            boardError = ex.Message;
                        }
                        var expectBoardError = op.Value<bool?>("expectError") ?? false;
                        if (expectBoardError && boardError == null)
                        {
                            failures.Add($"{at}: expected an error, board returned {Show(board.Keys.ToList())}");
                        }
                        if (!expectBoardError && boardError != null)
                        {
                            failures.Add($"{at}: unexpected error: {boardError}");
                        }
                        if (op["expect"] is JObject expectHands && board != null)
                        {
                            // The filtered board holds exactly the hands of that
                            // box: the key set must match, not merely include.
                            var expectedKeys = expectHands.Properties()
                                .Select(p => names.TryGetValue(p.Name, out var mapped) ? mapped : p.Name)
                                .OrderBy(k => k, StringComparer.Ordinal).ToList();
                            var actualKeys = board.Keys.OrderBy(k => k, StringComparer.Ordinal).ToList();
                            if (!SameList(actualKeys, expectedKeys))
                            {
                                failures.Add($"{at}: board hands expected {Show(expectedKeys)}, got {Show(actualKeys)}");
                            }
                            foreach (var pair in expectHands)
                            {
                                var key = names.TryGetValue(pair.Key, out var mapped) ? mapped : pair.Key;
                                var actual = Ids(board.GetOrDefault(key) ?? new List<DealtCard>());
                                var expected = StringList(pair.Value);
                                if (!SameList(actual, expected))
                                {
                                    failures.Add($"{at}: board[{pair.Key}] expected {Show(expected)}, got {Show(actual)}");
                                }
                            }
                        }
                        break;
                    }

                    case "play":
                    {
                        var expectError = op.Value<bool?>("expectError") ?? false;
                        string error = null;
                        Collect();
                        try
                        {
                            var advance = op.Value<double?>("advanceTurns");
                            // No "outcome" key is a play with none, named "" (corpus version 9).
                            session.Play(op.Value<string>("card"), op.Value<string>("outcome") ?? "", op.Value<string>("from"),
                                advance != null ? new PlayOptions { AdvanceTurns = advance } : new PlayOptions());
                        }
                        catch (Exception ex)
                        {
                            error = ex.Message;
                        }
                        CheckTrace(at, op);
                        if (expectError && error == null)
                        {
                            failures.Add($"{at}: expected an error, play succeeded");
                        }
                        if (!expectError && error != null)
                        {
                            failures.Add($"{at}: unexpected error: {error}");
                        }
                        break;
                    }

                    // Corpus 21: the card leaves the hand unplayed, starting its Redraw.
                    case "discard":
                    {
                        var expectError = op.Value<bool?>("expectError") ?? false;
                        string error = null;
                        Collect();
                        try
                        {
                            session.Discard(op.Value<string>("card"), op.Value<string>("from"));
                        }
                        catch (Exception ex)
                        {
                            error = ex.Message;
                        }
                        if (expectError && error == null)
                        {
                            failures.Add($"{at}: expected the discard to be refused");
                        }
                        if (!expectError && error != null)
                        {
                            failures.Add($"{at}: unexpected error: {error}");
                        }
                        CheckTrace(at, op);
                        break;
                    }

                    case "advanceTurns":
                        session.AdvanceTurns(op.Value<string>("box"), op.Value<double>("n"));
                        break;

                    case "assertOutcomes":
                    {
                        var expect = (JObject)op["expect"];
                        var views = session.Outcomes(op.Value<string>("card"), op.Value<string>("from"));
                        foreach (var pair in expect)
                        {
                            var view = views.Find(v => v.GameId == pair.Key);
                            var actual = view != null && view.Available;
                            var expected = pair.Value.Value<bool>();
                            if (actual != expected)
                            {
                                failures.Add($"{at}: {pair.Key} expected {(expected ? "true" : "false")}, got {(actual ? "true" : "false")}");
                            }
                        }
                        break;
                    }

                    case "assertOutcomeOrder":
                    {
                        // The ORDER outcomes come back in, which is the player's
                        // menu: the bundle carries the author's order, not id order.
                        var want = ((JArray)op["expect"]).Select(x => x.Value<string>()).ToList();
                        var got = session.Outcomes(op.Value<string>("card"), op.Value<string>("from"))
                            .Select(v => v.GameId).ToList();
                        if (!want.SequenceEqual(got))
                        {
                            failures.Add($"{at}: expected [{string.Join(", ", want)}], got [{string.Join(", ", got)}]");
                        }
                        break;
                    }

                    case "assertOutcomeFields":
                    {
                        // Game data riding out with the outcome, as a card's
                        // fields ride out with the card: the engine hands over
                        // what the bundle wrote and reads none of it. An outcome
                        // that carries none reads as an empty map, never a hole.
                        var expect = (JObject)op["expect"];
                        var views = session.Outcomes(op.Value<string>("card"), op.Value<string>("from"));
                        foreach (var pair in expect)
                        {
                            var view = views.Find(v => v.GameId == pair.Key);
                            var actual = view != null ? view.Fields : null;
                            var expected = (JObject)pair.Value;
                            if (!FieldsMatch(actual, expected))
                            {
                                failures.Add($"{at}: {pair.Key} expected {ShowJsonFields(expected)}, got {ShowFields(actual)}");
                            }
                        }
                        break;
                    }

                    case "assertCardFields":
                    {
                        // A card's fields as the board hands them over: raw,
                        // sparse, no default filled in. A card that carries
                        // none reads as an empty map.
                        var from = op.Value<string>("from");
                        var key = names.TryGetValue(from, out var mapped) ? mapped : from;
                        var board = session.Board().GetOrDefault(key) ?? new List<DealtCard>();
                        foreach (var pair in (JObject)op["expect"])
                        {
                            var card = board.Find(v => v.Id == pair.Key);
                            if (card == null)
                            {
                                failures.Add($"{at}: {pair.Key} is not on board[{from}]");
                                continue;
                            }
                            var expected = (JObject)pair.Value;
                            // With `effective`, through the helper and the box's declarations.
                            var actual = op["effective"] is JObject effective
                                ? FieldHelpers.EffectiveFields(FieldHelpers.FieldDecls(bundle, effective.Value<string>("box")), card.Fields)
                                : card.Fields;
                            if (!FieldsMatch(actual, expected))
                            {
                                failures.Add($"{at}: {pair.Key} expected {ShowJsonFields(expected)}, got {ShowFields(actual)}");
                            }
                        }
                        break;
                    }

                    case "assertCardExtensions":
                    {
                        // A card's Storylet extension values as the board hands
                        // them over: raw and sparse, any JSON, compared deeply.
                        // A card that carries none reads as an empty map.
                        var from = op.Value<string>("from");
                        var key = names.TryGetValue(from, out var mapped) ? mapped : from;
                        var board = session.Board().GetOrDefault(key) ?? new List<DealtCard>();
                        foreach (var pair in (JObject)op["expect"])
                        {
                            var card = board.Find(v => v.Id == pair.Key);
                            if (card == null)
                            {
                                failures.Add($"{at}: {pair.Key} is not on board[{from}]");
                                continue;
                            }
                            // With `effective`, one extension's values through the
                            // helpers and that extension's card declarations.
                            object actual = card.Extensions ?? new OrderedMap<string, OrderedMap<string, object>>();
                            if (op["effective"] is JObject effective)
                            {
                                var ext = effective.Value<string>("extension");
                                actual = FieldHelpers.EffectiveFields(FieldHelpers.ExtensionDecls(bundle, ext, "card"), card.Extensions?.GetOrDefault(ext));
                            }
                            var want = ShowJson(StoryletJson.ToJsonTree(pair.Value));
                            var got = ShowJson(actual);
                            if (want != got) failures.Add($"{at}: {pair.Key} expected {want}, got {got}");
                        }
                        break;
                    }

                    case "assertOutcomeExtensions":
                    {
                        var views = session.Outcomes(op.Value<string>("card"), op.Value<string>("from"));
                        var actual = new OrderedMap<string, object>();
                        foreach (var pair in (JObject)op["expect"])
                        {
                            actual.Set(pair.Key, (object)views.Find(v => v.GameId == pair.Key)?.Extensions ?? new OrderedMap<string, object>());
                        }
                        var want = ShowJson(StoryletJson.ToJsonTree(op["expect"]));
                        var got = ShowJson(actual);
                        if (want != got) failures.Add($"{at}: expected {want}, got {got}");
                        break;
                    }

                    case "scribble":
                    {
                        // A careless host: deface the fields the engine handed
                        // over, in place (not boxes, not extension values, which
                        // are read-only). Nothing is asserted here; the asserts
                        // that follow must read the bundle unchanged.
                        var from = op.Value<string>("from");
                        var key = names.TryGetValue(from, out var mapped) ? mapped : from;
                        foreach (var card in session.Board().GetOrDefault(key) ?? new List<DealtCard>())
                        {
                            ScribbleView(card.Fields);
                            foreach (var outcome in session.Outcomes(card.Id, from)) ScribbleView(outcome.Fields);
                        }
                        break;
                    }

                    case "assertBoxExtensions":
                    {
                        var views = session.ListBoxes();
                        var actual = new OrderedMap<string, object>();
                        foreach (var pair in (JObject)op["expect"])
                        {
                            actual.Set(pair.Key, (object)views.Find(v => v.GameId == pair.Key)?.Extensions ?? new OrderedMap<string, object>());
                        }
                        var want = ShowJson(StoryletJson.ToJsonTree(op["expect"]));
                        var got = ShowJson(actual);
                        if (want != got) failures.Add($"{at}: expected {want}, got {got}");
                        break;
                    }

                    case "assertNodeExtensions":
                    {
                        // A node no view carries, read off the bundle by the
                        // helper, by the address a game already holds.
                        var raw = FieldHelpers.ExtensionsOf(bundle, op.Value<string>("kind"), op.Value<string>("address") ?? "");
                        object actual = raw;
                        if (op["effective"] is JObject effective)
                        {
                            var ext = effective.Value<string>("extension");
                            actual = FieldHelpers.EffectiveFields(FieldHelpers.ExtensionDecls(bundle, ext, op.Value<string>("kind")), raw.GetOrDefault(ext));
                        }
                        var want = ShowJson(StoryletJson.ToJsonTree(op["expect"]));
                        var got = ShowJson(actual);
                        if (want != got) failures.Add($"{at}: expected {want}, got {got}");
                        break;
                    }

                    case "assertState":
                    {
                        foreach (var pair in (JObject)op["expect"])
                        {
                            ExprValue actual = null;
                            string error = null;
                            try
                            {
                                actual = ReadState(session, pair.Key);
                            }
                            catch (Exception ex)
                            {
                                error = ex.Message;
                            }
                            var expected = StoryletJson.ToValue(pair.Value);
                            if (error != null || !actual.ValueEquals(expected))
                            {
                                failures.Add($"{at}: {pair.Key} expected {expected.ToJsonString()}, got {error ?? actual.ToJsonString()}");
                            }
                        }
                        break;
                    }

                    case "loadEnvelope":
                    {
                        // Raw JSON that need not be a save at all, handed to a
                        // fresh engine through the JSON layer, as a game's save
                        // file would be: it must be refused, naming what is wrong.
                        string loadError = null;
                        try
                        {
                            var fresh = new StoryletStudio.StoryletEngine.Engine(bundle, Options());
                            fresh.LoadGame(StoryletSave.FromJson(op["envelope"]));
                        }
                        catch (Exception ex)
                        {
                            loadError = ex.Message;
                        }
                        if (loadError == null)
                        {
                            failures.Add($"{at}: expected the envelope to be refused, it was loaded");
                        }
                        else
                        {
                            foreach (var want in StringList(op["expectRefused"]))
                            {
                                if (!loadError.Contains(want)) failures.Add($"{at}: expected the refusal to name \"{want}\", got \"{loadError}\"");
                            }
                        }
                        break;
                    }

                    case "saveLoad":
                    {
                        // Serialise the WHOLE engine, discard it, restore into a
                        // fresh one (semantic parity, not byte parity, unless the op
                        // asks for expectSameBytes). into: "B"
                        // restores into the case's EDITED bundle: the
                        // drifted-content contract. LoadGame rebuilds every flow,
                        // so the script's handles are re-taken. The envelope
                        // crosses the JSON layer on the way, as a game's save
                        // does, so every scripted save also holds the wire
                        // shape (storylets/save@3) to the engine's own.
                        var savedText = StoryletSave.ToJson(engine.SaveGame()).ToString();
                        var envelope = StoryletSave.FromJson(JObject.Parse(savedText));
                        var into = op.Value<string>("into") == "B" ? bundleB : bundle;
                        var target = new StoryletStudio.StoryletEngine.Engine(into, Options());
                        if (op.Value<bool?>("previewOnly") == true)
                        {
                            // The purity claim, checked rather than asserted: the
                            // engine that was asked what a load would cost writes
                            // the same envelope after the question as before it.
                            // The LIVE engine is not replaced, so the ops after
                            // this one prove the load did not happen.
                            var before = StoryletSave.ToJson(target.SaveGame()).ToString();
                            var previewReport = target.PreviewLoad(envelope);
                            if (StoryletSave.ToJson(target.SaveGame()).ToString() != before)
                            {
                                failures.Add($"{at}: PreviewLoad changed the engine it was asked about");
                            }
                            CheckReport(at, op["expectReport"], previewReport, failures);
                            break;
                        }
                        engine = target;
                        running = into;
                        CheckReport(at, op["expectReport"], engine.LoadGame(envelope), failures);
                        // Re-taken AND watched, as a lazily opened flow is
                        // (corpus version 12): a deal straight after a load into
                        // an edited build is where an eviction's reason shows.
                        handles = new Dictionary<string, Flow>();
                        foreach (var f in engine.Flows()) handles[f.Id] = Watch(f);
                        if (op.Value<bool?>("expectSameBytes") == true)
                        {
                            // Byte parity, this once: the loaded engine must
                            // write back exactly what it was given. A save that
                            // differs by the road taken to it fails here even
                            // when every value is right.
                            var savedAgain = StoryletSave.ToJson(engine.SaveGame()).ToString();
                            if (savedAgain != savedText)
                            {
                                failures.Add($"{at}: the loaded engine saves different bytes: before {savedText}, after {savedAgain}");
                            }
                        }
                        break;
                    }

                    case "parkFlow":
                    {
                        // Park: take the blob, then close. Closing is what
                        // releases the shared claims, which is the whole reason a
                        // visit parks rather than idling. keepOpen takes the blob
                        // and leaves the flow open, so a resumeFlow after it
                        // replaces a LIVE flow: a rollback to a checkpoint.
                        var name = op.Value<string>("flow");
                        parked[name] = engine.SaveFlow(name);
                        if (op.Value<bool?>("keepOpen") != true) engine.CloseFlow(name);
                        break;
                    }

                    case "resumeFlow":
                    {
                        var name = op.Value<string>("flow");
                        if (!parked.TryGetValue(name, out var saved))
                        {
                            failures.Add($"{at}: nothing is parked under \"{name}\"");
                            break;
                        }
                        // Ask before doing, then require the two answers to
                        // agree: a preview that does not predict the restore is
                        // worse than no preview.
                        var preview = engine.PreviewFlowRestore(name, saved);
                        LoadReport applied = null;
                        var opts = new OpenFlowOptions { Restore = saved, OnRestoreReport = r => applied = r };
                        if (op["seed"] != null) opts.Seed = SeedOf(op["seed"]);
                        handles[name] = Watch(engine.OpenFlow(name, opts));
                        if (applied == null)
                        {
                            failures.Add($"{at}: the restore produced no report");
                        }
                        else if (ReportShape(preview) != ReportShape(applied))
                        {
                            failures.Add($"{at}: PreviewFlowRestore said {ReportShape(preview)}, the restore did {ReportShape(applied)}");
                        }
                        CheckReport(at, op["expectReport"], applied ?? preview, failures);
                        break;
                    }

                    case "openFlow":
                    {
                        var opts = new OpenFlowOptions();
                        if (op["seed"] != null) opts.Seed = SeedOf(op["seed"]);
                        handles[op.Value<string>("flow")] = engine.OpenFlow(op.Value<string>("flow"), opts);
                        break;
                    }

                    case "closeFlow":
                        engine.CloseFlow(op.Value<string>("flow"));
                        break;

                    case "assertFlows":
                    {
                        // Order is a contract: SaveGame keys its flows in it,
                        // so two runtimes that disagree write different
                        // .storyletsave bytes for the same run.
                        var liveIds = new List<string>();
                        foreach (var f in engine.Flows()) liveIds.Add(f.Id);
                        var wantIds = new List<string>();
                        foreach (var v in (JArray)op["expect"]) wantIds.Add(v.Value<string>());
                        if (Show(liveIds) != Show(wantIds))
                        {
                            failures.Add($"{at}: flows are {Show(liveIds)}, expected {Show(wantIds)}");
                        }
                        break;
                    }

                    case "assertEngineRead":
                    {
                        // Engine-level read: world.* and shared refs answer; a
                        // per-flow ref must THROW (the teaching rule).
                        var path = op.Value<string>("path");
                        ExprValue engineValue = null;
                        string readError = null;
                        try { engineValue = engine.GetProperty(path); }
                        catch (StoryletError e) { readError = e.Message; }
                        var expectReadError = op.Value<bool?>("expectError") ?? false;
                        if (expectReadError && readError == null)
                        {
                            failures.Add($"{at}: expected an error, engine read of {path} returned {engineValue}");
                        }
                        if (!expectReadError && readError != null)
                        {
                            failures.Add($"{at}: unexpected error: {readError}");
                        }
                        if (op["expect"] != null && readError == null)
                        {
                            var expected = StoryletJson.ToValue(op["expect"]);
                            if (engineValue == null || !engineValue.ValueEquals(expected))
                            {
                                failures.Add($"{at}: {path} expected {expected}, got {engineValue}");
                            }
                        }
                        break;
                    }

                    case "keepPocket":
                    {
                        var name = op.Value<string>("flow") ?? "main";
                        if (!handles.TryGetValue(name, out var f))
                        {
                            f = Watch(engine.OpenFlow(name));
                            handles[name] = f;
                        }
                        DurableSave half;
                        try { half = f.SaveDurable(); }
                        catch (Exception e)
                        {
                            failures.Add($"{at}: unexpected error: {e.Message}");
                            break;
                        }
                        pockets[name] = Keep(at, op["expect"], half);
                        break;
                    }

                    case "keepMemory":
                    {
                        DurableSave half;
                        try { half = engine.SaveDurable(); }
                        catch (Exception e)
                        {
                            failures.Add($"{at}: unexpected error: {e.Message}");
                            break;
                        }
                        memory = Keep(at, op["expect"], half);
                        break;
                    }

                    case "newRun":
                    {
                        // The world restarts: a fresh engine, no flow, no handle.
                        // What crosses is what the script kept, and only through
                        // the durable verbs.
                        running = op.Value<string>("into") == "B" ? bundleB : bundle;
                        engine = new StoryletStudio.StoryletEngine.Engine(running, Options());
                        handles = new Dictionary<string, Flow>();
                        if (memory == null) break;
                        LoadReport report;
                        try { report = engine.LoadDurable(memory); }
                        catch (Exception e)
                        {
                            failures.Add($"{at}: unexpected error: {e.Message}");
                            break;
                        }
                        CheckReport(at, op["expectReport"], report, failures);
                        break;
                    }

                    case "openFlowDurable":
                    {
                        var name = op.Value<string>("flow");
                        if (!pockets.TryGetValue(name, out var pocket))
                        {
                            failures.Add($"{at}: no pocket is kept under \"{name}\"");
                            break;
                        }
                        var withRestore = op.Value<bool?>("withRestore") == true;
                        FlowSave restore = null;
                        if (withRestore && !parked.TryGetValue(name, out restore))
                        {
                            failures.Add($"{at}: nothing is parked under \"{name}\"");
                            break;
                        }
                        LoadReport applied = null;
                        var opts = new OpenFlowOptions { Durable = pocket, Restore = restore, OnRestoreReport = r => applied = r };
                        if (op["seed"] != null) opts.Seed = SeedOf(op["seed"]);
                        Flow opened = null;
                        string error = null;
                        try { opened = engine.OpenFlow(name, opts); }
                        catch (Exception e) { error = e.Message; }
                        if (op.Value<bool?>("expectError") == true)
                        {
                            // Refused before anything changed: the handle the
                            // script holds under that name (if any) is left
                            // exactly as it was.
                            if (error == null) failures.Add($"{at}: expected an error, the flow opened");
                            break;
                        }
                        if (error != null)
                        {
                            failures.Add($"{at}: unexpected error: {error}");
                            break;
                        }
                        handles[name] = Watch(opened);
                        if (applied == null) failures.Add($"{at}: the durable open produced no report");
                        else CheckReport(at, op["expectReport"], applied, failures);
                        break;
                    }

                    case "reset":
                        engine = new StoryletStudio.StoryletEngine.Engine(bundle, Options());
                        running = bundle;
                        handles = new Dictionary<string, Flow>();
                        break;

                    default:
                        failures.Add($"{at}: unknown op");
                        break;
                }
            }
            return failures;
        }
    }
}
