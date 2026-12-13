// Save-file plumbing over the .storyletsave file (storylets/savefile@1): the
// HOST's file - the engine's envelope (storylets/save@3; storylets/save@2 and
// storylets/save@1 still read) plus, when the host keeps one, its @world container. Mirrors
// @storylet-studio/runtime/helpers' save.ts: "host saves its container once,
// each engine saves its own envelope" (design/flows.md) folded into one file
// for the single-host case. These helpers are the string boundary - a
// foreign or malformed blob throws rather than corrupting a run. Pure (no
// UnityEngine), so the dotnet TestHost compiles and exercises this layer too.

using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>A parsed .storyletsave file: the engine's envelope plus the
    /// host's @world values (null when the file carries none). The ENGINE
    /// never reads or writes World - the host applies it to its container.</summary>
    public sealed class SaveFile
    {
        public SaveEnvelope Engine;
        public OrderedMap<string, ExprValue> World;
    }

    /// <summary>The host's @world container, as LoadState takes it: what it
    /// holds now, and a way to put values in. A game whose @world is its own
    /// object implements this; a kernel PropertyBag is wrapped with
    /// <see cref="StoryletSave.WorldOf"/>.</summary>
    public interface IWorldContainer
    {
        /// <summary>A copy of the values it holds now.</summary>
        OrderedMap<string, ExprValue> Snapshot();
        /// <summary>Put these values in over what it holds.</summary>
        void Load(OrderedMap<string, ExprValue> values);
    }

    public static class StoryletSave
    {
        /// <summary>A kernel PropertyBag as an <see cref="IWorldContainer"/>.</summary>
        public static IWorldContainer WorldOf(PropertyBag bag) => new BagWorld(bag);

        private sealed class BagWorld : IWorldContainer
        {
            private readonly PropertyBag _bag;
            public BagWorld(PropertyBag bag) { _bag = bag; }
            public OrderedMap<string, ExprValue> Snapshot() => _bag.Clone().Values;
            public void Load(OrderedMap<string, ExprValue> values) { _bag.Load(values); }
        }

        /// <summary>The current engine state (and the host's @world values, if
        /// given) as pretty-printed .storyletsave JSON.</summary>
        public static string SerializeState(Engine engine, OrderedMap<string, ExprValue> world = null)
        {
            var file = new JObject
            {
                ["schema"] = Model.SAVEFILE_SCHEMA,
                ["engine"] = ToJson(engine.SaveGame()),
            };
            if (world != null) file["world"] = BagToken(world);
            return file.ToString(Formatting.Indented);
        }

        /// <summary>Capture the whole engine (and the host's @world values, if
        /// given) as the tagged save-file OBJECT.
        ///
        /// Four verbs, in Patterplay's pairing (Patter's runtime helpers save.ts and
        /// all four of its runtimes): SaveState / LoadState work on the PARSED
        /// object, SerializeState / DeserializeState on TEXT. This port matched
        /// the JS reference, and the reference did not match the family, until
        /// 2026-08-29; Godot and Unreal already had the family shape.</summary>
        public static SaveFile SaveState(Engine engine, OrderedMap<string, ExprValue> world = null)
        {
            return new SaveFile { Engine = engine.SaveGame(), World = world };
        }

        /// <summary>Restore a SaveState file into an engine (every flow is
        /// rebuilt; re-take your Flow handles afterwards). Throws on a foreign
        /// or malformed file. Returns the file's @world values, if any; the
        /// engine itself never touches them.
        ///
        /// <paramref name="world"/>, the host's @world container, when given,
        /// takes the file's @world values BEFORE the engine loads, so the load's
        /// check of each held card reads the saved world rather than the one the
        /// game had; a refused load puts the container back as it was. Without
        /// it, apply the returned values before loading for the same check.
        ///
        /// <paramref name="onReport"/>, when given, receives the LoadReport the
        /// load produced (what the build dropped, defaulted or evicted), which
        /// this helper used to drop: the JS reference's `{ onReport }`. Optional,
        /// so the return value stays the @world values and existing calls are
        /// unchanged.</summary>
        public static OrderedMap<string, ExprValue> LoadState(Engine engine, SaveFile file, Action<LoadReport> onReport = null, IWorldContainer world = null)
        {
            if (file == null || file.Engine == null)
            {
                throw new StoryletError($"not a storylets save (expected schema \"{Model.SAVEFILE_SCHEMA}\")");
            }
            var before = world?.Snapshot();
            if (world != null && file.World != null) world.Load(file.World);
            LoadReport report;
            try
            {
                report = engine.LoadGame(file.Engine);
            }
            catch
            {
                if (before != null) world.Load(before);
                throw;
            }
            onReport?.Invoke(report);
            return file.World;
        }

        /// <summary>Parse + restore a SerializeState string: the TEXT twin of
        /// LoadState, as Patterplay pairs them. Throws on malformed JSON, a
        /// foreign file or a project mismatch. <paramref name="onReport"/> and
        /// <paramref name="world"/> as LoadState's.</summary>
        public static OrderedMap<string, ExprValue> DeserializeState(Engine engine, string json, Action<LoadReport> onReport = null, IWorldContainer world = null)
        {
            JObject parsed;
            try
            {
                parsed = JObject.Parse(json);
            }
            catch (Exception e)
            {
                throw new StoryletError("not valid JSON", e);
            }
            var engineToken = parsed["engine"] as JObject;
            var engineSchema = engineToken?["schema"]?.Type == JTokenType.String ? engineToken.Value<string>("schema") : null;
            if (parsed.Value<string>("schema") != Model.SAVEFILE_SCHEMA
                || engineToken == null
                || (engineSchema != Model.SAVE_SCHEMA && engineSchema != Model.SAVE_SCHEMA_V2 && engineSchema != Model.SAVE_SCHEMA_V1))
            {
                throw new StoryletError($"not a storylets save (expected schema \"{Model.SAVEFILE_SCHEMA}\")");
            }
            SaveFile file;
            try
            {
                file = new SaveFile
                {
                    Engine = FromJson(engineToken),
                    World = parsed["world"] is JObject savedWorld ? ParseBag(savedWorld) : null,
                };
            }
            catch (StoryletError)
            {
                throw;
            }
            catch (Exception e)
            {
                throw new StoryletError($"malformed storylets save: {e.Message}", e);
            }
            return LoadState(engine, file, onReport, world);
        }

        // --- envelope <-> JObject (the TS SaveEnvelope wire shape) ---------------

        /// <summary>JS-style number token: integral doubles write as integers
        /// (JSON.stringify never emits "1.0"), everything else as a double.</summary>
        private static JValue NumToken(double n)
        {
            if (!double.IsNaN(n) && !double.IsInfinity(n)
                && n == Math.Floor(n) && Math.Abs(n) <= Model.MAX_SAFE_INTEGER)
            {
                return new JValue((long)n);
            }
            return new JValue(n);
        }

        private static JToken ValueToken(ExprValue v)
        {
            // A durable half read from a hand-edited file keeps what it could
            // not read as a null entry, and goes back out as null.
            if (v == null) return JValue.CreateNull();
            if (v.IsBool) return new JValue(v.AsBool);
            if (v.IsNumber) return NumToken(v.AsNumber);
            if (v.IsString) return new JValue(v.AsString);
            var arr = new JArray();
            foreach (var flag in v.AsFlags) arr.Add(flag);
            return arr;
        }

        private static JObject BagToken(OrderedMap<string, ExprValue> bag)
        {
            var o = new JObject();
            foreach (var pair in bag) o[pair.Key] = ValueToken(pair.Value);
            return o;
        }

        private static JObject KindToken(OrderedMap<string, OrderedMap<string, ExprValue>> kind)
        {
            var o = new JObject();
            foreach (var pair in kind) o[pair.Key] = BagToken(pair.Value);
            return o;
        }

        private static JObject PartitionToken(PropsPartition p)
        {
            return new JObject
            {
                ["story"] = BagToken(p.Story),
                ["box"] = KindToken(p.Box),
                ["deck"] = KindToken(p.Deck),
                ["hand"] = KindToken(p.Hand),
                ["value"] = KindToken(p.Value),
            };
        }

        private static JObject FlowToken(FlowSave f)
        {
            var turns = new JObject();
            foreach (var pair in f.Turns) turns[pair.Key] = NumToken(pair.Value);
            var cooldowns = new JObject();
            foreach (var pair in f.Cooldowns) cooldowns[pair.Key] = NumToken(pair.Value);
            var board = new JObject();
            foreach (var pair in f.Board)
            {
                var hand = new JArray();
                foreach (var id in pair.Value) hand.Add(id);
                board[pair.Key] = hand;
            }
            var playLog = new JArray();
            foreach (var record in f.PlayLog)
            {
                playLog.Add(new JObject
                {
                    ["card"] = record.Card,
                    ["outcome"] = record.Outcome,
                    ["turn"] = NumToken(record.Turn),
                });
            }
            // `props` only when the blob carries them: a version 2 envelope's
            // flows do not (the registry has them), a parked flow and a version 1
            // envelope's flows do.
            var o = new JObject();
            if (f.Props != null) o["props"] = PartitionToken(f.Props);
            o["turns"] = turns;
            o["prng"] = f.Prng;
            o["cooldowns"] = cooldowns;
            o["board"] = board;
            o["playLog"] = playLog;
            return o;
        }

        /// <summary>A registry's values as JSON, keyed by registry key: for a game
        /// that passed its own registry, which saves it once beside each engine's
        /// envelope. The same shape as an envelope's `registry`, and the same call
        /// Patterplay's PatterSave has, so a game running both writes its registry
        /// through either.</summary>
        public static JObject SaveRegistry(ScopeRegistry registry)
        {
            return KindToken(registry.Save());
        }

        /// <summary>Lay a <see cref="SaveRegistry"/> object over a registry, before or
        /// after each engine's LoadGame: values for a key nobody has registered yet
        /// wait in the registry and are handed over when it registers.</summary>
        public static void LoadRegistry(ScopeRegistry registry, JObject values)
        {
            registry.Load(ParseKind(values));
        }

        public static JObject ToJson(SaveEnvelope env)
        {
            var content = ContentToken(env.Content);
            var flows = new JObject();
            foreach (var pair in env.Flows) flows[pair.Key] = FlowToken(pair.Value);
            var o = new JObject
            {
                ["schema"] = env.Schema,
                ["content"] = content,
            };
            // A standalone engine's registry values, keyed by registry key
            // (`story`, `world`, `storylets/...`): the JS envelope's `registry`.
            if (env.Registry != null) o["registry"] = KindToken(env.Registry);
            o["shared"] = SharedToken(env.Shared);
            o["flows"] = flows;
            return o;
        }

        private static JObject ContentToken(BundleContent c)
        {
            var content = new JObject();
            if (c == null) return content;
            if (c.Project != null) content["project"] = c.Project;
            if (c.Version != null) content["version"] = c.Version;
            if (c.Hash != null) content["hash"] = c.Hash;
            return content;
        }

        private static BundleContent ParseContent(JToken token)
        {
            var c = new BundleContent();
            if (!(token is JObject content)) return c;
            c.Project = content.Value<string>("project");
            c.Version = content.Value<string>("version");
            c.Hash = content.Value<string>("hash");
            return c;
        }

        // --- durable halves <-> JObject (the TS DurableSave wire shape) ----------

        /// <summary>A durable half (Engine.SaveDurable or Flow.SaveDurable) as
        /// JSON, in the reference's key order: schema, content, values, spent.
        /// <c>ToJson(half).ToString(Formatting.None)</c> is the text the JS
        /// reference's JSON.stringify writes for the same half, byte for byte,
        /// which is how a game keeps one between runs.</summary>
        public static JObject ToJson(DurableSave half)
        {
            var spent = new JArray();
            foreach (var id in half.Spent ?? new List<string>()) spent.Add(id);
            return new JObject
            {
                ["schema"] = half.Schema,
                ["content"] = ContentToken(half.Content),
                ["values"] = BagToken(half.Values ?? new OrderedMap<string, ExprValue>()),
                ["spent"] = spent,
            };
        }

        /// <summary>A durable half back from its JSON, for Engine.LoadDurable or
        /// OpenFlowOptions.Durable. Parsed as it stands, so the load, not this
        /// parse, refuses a shape or a project it does not know: a schema or
        /// project that is not a string is kept as JS's String() prints it, and
        /// one that is absent as null, which the refusal quotes as
        /// "undefined".</summary>
        public static DurableSave DurableFromJson(JObject o)
        {
            var content = ParseContent(o["content"]);
            // The project as JS's String() prints it, null when absent, which
            // the refusal quotes as "undefined": the same words in every runtime.
            content.Project = o["content"] is JObject c ? JsText(c["project"]) : null;
            var half = new DurableSave
            {
                // Only a string is the tag: an array whose text happens to spell
                // it (["storylets/durable@1"]) is refused, as JS refuses it.
                Schema = o["schema"] != null && o["schema"].Type != JTokenType.String && JsText(o["schema"]) == Model.DURABLE_SCHEMA
                    ? Model.DURABLE_SCHEMA + " " : JsText(o["schema"]),
                Content = content,
                Values = DurableValues(o["values"]),
            };
            if (o["spent"] is JArray spent)
            {
                foreach (var id in spent) half.Spent.Add(id.Value<string>());
            }
            return half;
        }

        /// <summary>A JSON token as JavaScript's String() prints it, null when
        /// absent (the refusal then says "undefined"): the text the reference's
        /// durable refusals quote for a schema or project that is not a
        /// string.</summary>
        private static string JsText(JToken token)
        {
            if (token == null) return null;
            switch (token.Type)
            {
                case JTokenType.Null: return "null";
                case JTokenType.Boolean: return token.Value<bool>() ? "true" : "false";
                case JTokenType.Integer:
                case JTokenType.Float: return ExprValue.JsNumber(token.Value<double>());
                case JTokenType.String: return token.Value<string>();
                // Array.prototype.join: a null item is empty.
                case JTokenType.Array:
                    return string.Join(",", ((JArray)token).Select(t => t.Type == JTokenType.Null ? "" : JsText(t)));
                case JTokenType.Object: return "[object Object]";
                default: return null;
            }
        }

        /// <summary>A durable half's values. A value no property can hold (a
        /// null, an object, an array of anything but strings) is kept as a
        /// null entry, never as a value: the load then reports it as JS does,
        /// retyped where the address is durable on that side and dropped where
        /// it is not, and writes nothing for it.</summary>
        private static OrderedMap<string, ExprValue> DurableValues(JToken token)
        {
            var bag = new OrderedMap<string, ExprValue>();
            if (!(token is JObject o)) return bag;
            foreach (var pair in o)
            {
                var v = pair.Value;
                bool readable = v.Type == JTokenType.Boolean || v.Type == JTokenType.Integer
                    || v.Type == JTokenType.Float || v.Type == JTokenType.String
                    || (v is JArray items && items.All(t => t.Type == JTokenType.String));
                bag.Set(pair.Key, readable ? StoryletJson.ToValue(v) : null);
            }
            return bag;
        }

        private static OrderedMap<string, ExprValue> ParseBag(JToken token)
        {
            var bag = new OrderedMap<string, ExprValue>();
            if (!(token is JObject o)) return bag;
            foreach (var pair in o) bag.Set(pair.Key, StoryletJson.ToValue(pair.Value));
            return bag;
        }

        private static OrderedMap<string, OrderedMap<string, ExprValue>> ParseKind(JToken token)
        {
            var kind = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            if (!(token is JObject o)) return kind;
            foreach (var pair in o) kind.Set(pair.Key, ParseBag(pair.Value));
            return kind;
        }

        /// <summary>The engine's shared half: the properties plus the spent set
        /// (design/shared-scarcity.md).</summary>
        private static JObject SharedToken(SharedSave shared)
        {
            var spent = new JArray();
            foreach (var id in shared.Spent ?? new List<string>()) spent.Add(id);
            var o = new JObject();
            // Version 1 only: a version 2 envelope's shared properties are the
            // registry's.
            if (shared.Props != null) o["props"] = PartitionToken(shared.Props);
            o["spent"] = spent;
            return o;
        }

        private static SharedSave ParseShared(JToken token)
        {
            var shared = new SharedSave();
            var o = token as JObject;
            if (o == null) return shared;
            shared.Props = o["props"] is JObject ? ParsePartition(o["props"]) : null;
            if (o["spent"] is JArray spent)
            {
                foreach (var id in spent) shared.Spent.Add(id.Value<string>());
            }
            return shared;
        }

        private static PropsPartition ParsePartition(JToken token)
        {
            var p = new PropsPartition();
            if (!(token is JObject o)) return p;
            p.Story = ParseBag(o["story"]);
            p.Box = ParseKind(o["box"]);
            p.Deck = ParseKind(o["deck"]);
            p.Hand = ParseKind(o["hand"]);
            p.Value = ParseKind(o["value"]);
            return p;
        }

        private static FlowSave ParseFlow(JObject o)
        {
            var f = new FlowSave { Props = o["props"] is JObject ? ParsePartition(o["props"]) : null };
            if (o["turns"] is JObject turns)
            {
                foreach (var pair in turns) f.Turns.Set(pair.Key, pair.Value.Value<double>());
            }
            f.Prng = o.Value<uint>("prng");
            if (o["cooldowns"] is JObject cooldowns)
            {
                foreach (var pair in cooldowns) f.Cooldowns.Set(pair.Key, pair.Value.Value<double>());
            }
            if (o["board"] is JObject board)
            {
                foreach (var pair in board)
                {
                    var ids = new List<string>();
                    foreach (var id in (JArray)pair.Value) ids.Add(id.Value<string>());
                    f.Board.Set(pair.Key, ids);
                }
            }
            if (o["playLog"] is JArray playLog)
            {
                foreach (var item in playLog)
                {
                    var record = (JObject)item;
                    f.PlayLog.Add(new PlayRecord
                    {
                        Card = record.Value<string>("card"),
                        Outcome = record.Value<string>("outcome"),
                        Turn = record.Value<double>("turn"),
                    });
                }
            }
            return f;
        }

        /// <summary>An envelope already read as JSON. Anything but an object
        /// is refused as not a save at all, as LoadGame refuses a null
        /// envelope (the hands-on review, 2026-10, foundation 5).</summary>
        public static SaveEnvelope FromJson(JToken token)
        {
            if (token is JObject o) return FromJson(o);
            throw new StoryletError($"not a Storylets save: expected an object, got {BundleLoader.Describe(token)}");
        }

        /// <summary>A missing `content` is left null, so LoadGame refuses the
        /// envelope naming it rather than reading it as another project's.</summary>
        public static SaveEnvelope FromJson(JObject o)
        {
            // The schema as the JSON carries it, so LoadGame can read either
            // version and refuse anything else.
            var env = new SaveEnvelope
            {
                Schema = o["schema"]?.Type == JTokenType.String ? o.Value<string>("schema") : null,
            };
            env.Content = o["content"] is JObject ? ParseContent(o["content"]) : null;
            if (o["registry"] is JObject registry) env.Registry = ParseKind(registry);
            env.Shared = ParseShared(o["shared"]);
            if (o["flows"] is JObject flows)
            {
                foreach (var pair in flows) env.Flows.Set(pair.Key, ParseFlow((JObject)pair.Value));
            }
            return env;
        }
    }
}
