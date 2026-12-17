// DescribeBundle: the bundle inspector's runtime half. Port of packages/runtime/src/describe.ts.
//
// A BUNDLE-level API, deliberately NOT a flow method: it answers the integrator's question ("I dropped a
// .storyletsc into my project, what may my game code call?") from the imported asset alone, with no flow, no
// state and no game running. That shows where the game's side ends and the engine's begins: hands are what
// Deal() takes, tag groups and tags are what Peek() criteria are drawn from, and declared properties are what
// expressions read and a game may set. Card lists are deliberately absent: cards are the engine's business,
// and counts are the orientation an integrator needs.
//
// Everything is in bundle order, so the description is deterministic and two
// runtimes render the same rows in the same sequence. The property scopes are
// the static twin of Flow.ListProperties(): the same stores, in the same
// order, before anything is instantiated (a hand instance carries its
// template's declarations, exactly as a flow's hand bags do).

using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>What bundle this is: the staleness/identity triple plus the
    /// schema tag.</summary>
    public sealed class BundleIdentity
    {
        /// <summary>The bundle schema tag ("storylets/bundle@1", or "@0" from
        /// before the project map).</summary>
        public string Schema;
        /// <summary>content.project: the project name a save must agree with.</summary>
        public string Project;
        /// <summary>content.version: the authored bundle version.</summary>
        public string Version;
        /// <summary>content.hash: hash32 over the canonical source shards.</summary>
        public string Hash;
        /// <summary>"full" | "stripped": whether authoring metadata survived.</summary>
        public string Metadata;
    }

    /// <summary>One hole this hand fills from a property rather than with a
    /// tag: the hand MOVES when that property is written. Group is the tag group's gameId, From
    /// the reference exactly as authored.</summary>
    public sealed class MovableHole
    {
        public string Group;
        public string From;
    }

    /// <summary>One hand: the Deal() surface. GameId is the name Deal() is
    /// called with.</summary>
    public sealed class HandSummary
    {
        public string GameId;
        /// <summary>Null when the hand has no title.</summary>
        public string Title;
        /// <summary>The owning box's gameId (Peek's first argument for the same
        /// stock).</summary>
        public string Box;
        /// <summary>The effective slot cap: the hand's override, else its
        /// template's or rule's, else PositiveInfinity ("unbounded").</summary>
        public double Slots;
        /// <summary>The hand template's gameId; null for a standalone
        /// (inline-rule) hand.</summary>
        public string Template;
        /// <summary>The holes filled from a property, in bundle order; EMPTY
        /// when the hand has none, which is the ordinary case. It is the one
        /// thing about a hand its name cannot say: writing that property moves
        /// the hand, and SetProperty is the whole verb.</summary>
        public List<MovableHole> Movable = new List<MovableHole>();

        /// <summary>The slot cap as the inspectors show it ("unbounded" for the
        /// uncapped hand).</summary>
        public string SlotsLabel =>
            double.IsPositiveInfinity(Slots) ? "unbounded" : ExprValue.JsNumber(Slots);
    }

    /// <summary>One tag group and its tags, by gameId: the Peek() criteria
    /// surface (a criteria entry is { group gameId: tag gameId }).</summary>
    public sealed class TagGroupSummary
    {
        public string GameId;
        public List<string> Tags = new List<string>();
    }

    /// <summary>Per-box counts: orientation, not inventory.</summary>
    public sealed class BoxCounts
    {
        public int Decks;
        public int Cards;
        public int Hands;
        public int Templates;
        public int TagGroups;
    }

    /// <summary>One box: identity, its ranking policy, its tag groups, counts.</summary>
    public sealed class BoxSummary
    {
        public string GameId;
        /// <summary>Null when the box has no title.</summary>
        public string Title;
        /// <summary>The box is on the project map: it may name the map's group in peek criteria beside its own
        /// TagGroups, which list the box's OWN groups only. False is "not on the
        /// map".</summary>
        public bool UsesMap;
        /// <summary>The only per-box ranking policy: whether a more specific
        /// card outranks a less specific one of equal priority.</summary>
        public bool RankingSpecificity;
        /// <summary>Set on a TIMED box: how long one
        /// of its turns lasts. An integrator reading a bundle needs it to know
        /// which boxes their host must tick, and how often. Null is the ordinary
        /// box.</summary>
        public double? TurnSeconds;
        /// <summary>True on a box whose clock the GAME moves, so a play advances
        /// nothing: an integrator reading a bundle needs it to know which boxes
        /// their host must tick. TurnSeconds is set too on a TIMED box; alone,
        /// it is the game's own beat (a calendar). False is the ordinary box,
        /// whose clock a play moves.</summary>
        public bool GameClock;
        /// <summary>How many cards in this box are DURABLE: their redraw:never spend outlives the run, so a server has to
        /// lift and restore it. Zero on the ordinary box.</summary>
        public int DurableCards;
        public List<TagGroupSummary> TagGroups = new List<TagGroupSummary>();
        public BoxCounts Counts = new BoxCounts();
    }

    /// <summary>One declared property: what expressions read and what a host
    /// may set.</summary>
    public sealed class PropertySummary
    {
        public string Name;
        /// <summary>boolean / number / string / enum / flags (PropertyTypes).</summary>
        public string Type;
        public ExprValue Default;
        /// <summary>Enum / flags options, where declared (null otherwise).</summary>
        public List<string> Values;
        /// <summary>Declared DURABLE: the value
        /// survives a run, and a server lifts and restores it across one. False
        /// is the ordinary run-scoped property.</summary>
        public bool Durable;
        public string Purpose;
    }

    /// <summary>The scope kinds a declaration block can belong to. Tag
    /// declarations compose into @hand for any ask that binds the tag. Host is a host scope other than @world (`@player`), its
    /// token the Owner.</summary>
    public static class PropertyScopeKinds
    {
        public const string World = "world";
        public const string Host = "host";
        public const string Story = "story";
        public const string Box = "box";
        public const string Deck = "deck";
        public const string Hand = "hand";
        public const string Tag = "tag";
    }

    /// <summary>One scope's declared properties. Owner is the owning entity's
    /// gameId (empty for world / story), or a host scope's token; Box names its
    /// box; Group names a tag's group. A zone of the project map is a tag scope
    /// with Group set and Box null: it belongs to none.</summary>
    public sealed class PropertyScopeSummary
    {
        public string Scope;
        public string Owner = "";
        /// <summary>A host scope that declares no names, so takes any (world
        /// or host only). False for every other scope.</summary>
        public bool Opaque;
        /// <summary>Null for world / story, and for a project-map zone.</summary>
        public string Box;
        /// <summary>Null except on tag scopes.</summary>
        public string Group;
        public List<PropertySummary> Properties = new List<PropertySummary>();
    }

    /// <summary>Whole-bundle counts: orientation, never card lists.</summary>
    public sealed class BundleTotals
    {
        public int Boxes;
        public int Decks;
        public int Cards;
        public int Hands;
        public int Templates;
        public int TagGroups;
    }

    /// <summary>The project map: its
    /// group, which boxes are on it, and how much geometry the bundle carries.
    /// Counts rather than the geometry itself: an inspector answers "what is in
    /// here", and a host that wants the polygons reads Bundle.Map.Geometry
    /// directly. The geometry counts are zero when the build did not ask for
    /// geometry (`export.map`); the group is there regardless, because hands and
    /// cards reference it.</summary>
    public sealed class MapSummary
    {
        /// <summary>The zone group's gameId: the name an opted-in box's peek
        /// criteria use.</summary>
        public string Group;
        /// <summary>Its tags (the zones), by gameId.</summary>
        public List<string> Tags = new List<string>();
        /// <summary>The opted-in boxes, by gameId, in bundle order.</summary>
        public List<string> Boxes = new List<string>();
        /// <summary>Drawn zones in the carried geometry.</summary>
        public int Zones;
        public int Backgrounds;
        /// <summary>Box gameId -> placed hands standing on the map: where the
        /// kiosks are. Only boxes with
        /// a site have a key.</summary>
        public OrderedMap<string, int> Sites = new OrderedMap<string, int>();
    }

    /// <summary>What a bundle offers a host, read from the asset alone.</summary>
    public sealed class BundleDescription
    {
        public BundleIdentity Identity = new BundleIdentity();
        public BundleTotals Totals = new BundleTotals();
        public List<BoxSummary> Boxes = new List<BoxSummary>();
        /// <summary>Every hand in the bundle, box by box: the Deal() surface.</summary>
        public List<HandSummary> Hands = new List<HandSummary>();
        /// <summary>The host scopes in bundle order (world, and any others such
        /// as player), story, then per box: the box, its decks, its hands, its
        /// tags; then the project map's zones, once. Scopes that declare
        /// nothing are omitted (world and story always show, so their absence
        /// reads as "this bundle declares none"; an undeclared world shows
        /// first, empty).</summary>
        public List<PropertyScopeSummary> Properties = new List<PropertyScopeSummary>();
        /// <summary>The project map, when the bundle has one. Null is the bundle
        /// with no map at all.</summary>
        public MapSummary Map;
    }

    /// <summary>The bundle inspector's runtime half: authoring-time inspection
    /// of an imported asset, no session required.</summary>
    public static class BundleInspector
    {
        /// <summary>Describe a compiled bundle: the callable surface of an
        /// imported asset, no session required. Bundle order throughout; the
        /// same shape every runtime returns.</summary>
        public static BundleDescription DescribeBundle(Bundle bundle)
        {
            var d = new BundleDescription();
            if (bundle == null) return d;

            d.Identity = new BundleIdentity
            {
                Schema = bundle.Schema,
                Project = bundle.Content?.Project,
                Version = bundle.Content?.Version,
                Hash = bundle.Content?.Hash,
                Metadata = bundle.Metadata,
            };
            foreach (var box in bundle.Boxes)
            {
                d.Totals.Boxes++;
                d.Totals.Decks += box.Decks.Count;
                d.Totals.Cards += CardCount(box);
                d.Totals.Hands += box.Hands.Count;
                d.Totals.Templates += box.HandTemplates.Count;
                d.Totals.TagGroups += box.TagGroups.Count;
                d.Boxes.Add(BoxSummaryOf(box));
                foreach (var hand in box.Hands) d.Hands.Add(HandSummaryOf(bundle, hand, box));
            }
            d.Properties = PropertyScopes(bundle);
            var map = bundle.Map;
            if (map?.Group != null)
            {
                d.Totals.TagGroups += 1;
                var summary = new MapSummary { Group = Model.EffectiveGameId(map.Group) };
                foreach (var tag in map.Group.Tags) summary.Tags.Add(Model.EffectiveGameId(tag));
                foreach (var box in bundle.Boxes)
                {
                    if (box.UsesMap) summary.Boxes.Add(Model.EffectiveGameId(box));
                }
                var geometry = map.Geometry;
                if (geometry != null)
                {
                    summary.Zones = geometry.Zones != null ? geometry.Zones.Count : 0;
                    summary.Backgrounds = geometry.Backgrounds != null ? geometry.Backgrounds.Count : 0;
                    if (geometry.Sites != null)
                    {
                        foreach (var pair in geometry.Sites) summary.Sites.Set(pair.Key, pair.Value != null ? pair.Value.Count : 0);
                    }
                }
                d.Map = summary;
            }
            return d;
        }

        private static int CardCount(Box box)
        {
            int cards = 0;
            foreach (var deck in box.Decks) cards += deck.Cards.Count;
            return cards;
        }

        private static BoxSummary BoxSummaryOf(Box box)
        {
            // A durable card is one whose own flag, else its deck's, says so:
            // the same inheritance Shared has.
            int durableCards = 0;
            foreach (var deck in box.Decks)
            {
                foreach (var card in deck.Cards)
                {
                    if ((card.Durable ?? deck.Durable) == true) durableCards++;
                }
            }
            var summary = new BoxSummary
            {
                GameId = Model.EffectiveGameId(box),
                Title = box.Title,
                UsesMap = box.UsesMap,
                RankingSpecificity = box.Ranking != null && box.Ranking.Specificity,
                TurnSeconds = box.Turn?.Seconds,
                GameClock = box.Turn != null,
                DurableCards = durableCards,
                Counts = new BoxCounts
                {
                    Decks = box.Decks.Count,
                    Cards = CardCount(box),
                    Hands = box.Hands.Count,
                    Templates = box.HandTemplates.Count,
                    TagGroups = box.TagGroups.Count,
                },
            };
            foreach (var group in box.TagGroups)
            {
                var g = new TagGroupSummary { GameId = Model.EffectiveGameId(group) };
                foreach (var tag in group.Tags) g.Tags.Add(Model.EffectiveGameId(tag));
                summary.TagGroups.Add(g);
            }
            return summary;
        }

        private static HandSummary HandSummaryOf(Bundle bundle, Hand hand, Box box)
        {
            var template = TemplateOf(hand, box);
            return new HandSummary
            {
                GameId = Model.EffectiveGameId(hand),
                Title = hand.Title,
                Box = Model.EffectiveGameId(box),
                Slots = HandSlots(hand, template),
                Template = template != null ? Model.EffectiveGameId(template) : null,
                Movable = MovableHoles(bundle, hand, box),
            };
        }

        /// <summary>Every declaration block, in the order a flow lists its
        /// properties: the host scopes (with an empty @world when the bundle
        /// declares none), story, then each box's own, its decks', its hands'
        /// and its tags', then the project map's zones, once and after every
        /// box, as the engine builds their bags. A zone is a tag scope with no
        /// box, because it belongs to none. Empty blocks are left out, except
        /// the host scopes and story.</summary>
        private static List<PropertyScopeSummary> PropertyScopes(Bundle bundle)
        {
            var scopes = new List<PropertyScopeSummary>();
            var hosts = Model.BundleHostScopes(bundle);
            if (!hosts.Exists(h => h.Token == "world"))
            {
                scopes.Add(new PropertyScopeSummary { Scope = PropertyScopeKinds.World });
            }
            foreach (var host in hosts)
            {
                var summary = new PropertyScopeSummary
                {
                    Scope = host.Token == "world" ? PropertyScopeKinds.World : PropertyScopeKinds.Host,
                    Owner = host.Token == "world" ? "" : host.Token,
                    Opaque = host.Declarations == null,
                };
                if (host.Declarations != null)
                {
                    foreach (var decl in host.Declarations)
                    {
                        summary.Properties.Add(new PropertySummary
                        {
                            Name = decl.Name, Type = decl.Type, Default = decl.DefaultOrTypeDefault(),
                            Values = decl.Values, Purpose = decl.Purpose,
                        });
                    }
                }
                scopes.Add(summary);
            }
            scopes.Add(new PropertyScopeSummary
            {
                Scope = PropertyScopeKinds.Story,
                Properties = Summarise(bundle.Story?.Properties),
            });
            foreach (var box in bundle.Boxes)
            {
                string boxGameId = Model.EffectiveGameId(box);
                Push(scopes, PropertyScopeKinds.Box, boxGameId, boxGameId, null, box.Properties);
                foreach (var deck in box.Decks)
                {
                    Push(scopes, PropertyScopeKinds.Deck, Model.EffectiveGameId(deck), boxGameId, null, deck.Properties);
                }
                foreach (var hand in box.Hands)
                {
                    Push(scopes, PropertyScopeKinds.Hand, Model.EffectiveGameId(hand), boxGameId, null,
                        HandDecls(hand, box));
                }
                foreach (var group in box.TagGroups)
                {
                    string groupGameId = Model.EffectiveGameId(group);
                    foreach (var tag in group.Tags)
                    {
                        Push(scopes, PropertyScopeKinds.Tag, Model.EffectiveGameId(tag), boxGameId, groupGameId,
                            tag.Properties);
                    }
                }
            }
            var map = bundle.Map;
            if (map?.Group != null)
            {
                string group = Model.EffectiveGameId(map.Group);
                foreach (var tag in map.Group.Tags)
                {
                    Push(scopes, PropertyScopeKinds.Tag, Model.EffectiveGameId(tag), null, group, tag.Properties);
                }
            }
            return scopes;
        }

        private static void Push(List<PropertyScopeSummary> scopes, string scope, string owner, string box, string group,
            List<PropertyDecl> decls)
        {
            if (decls == null || decls.Count == 0) return;
            scopes.Add(new PropertyScopeSummary
            {
                Scope = scope,
                Owner = owner,
                Box = box,
                Group = group,
                Properties = Summarise(decls),
            });
        }

        private static List<PropertySummary> Summarise(List<PropertyDecl> decls)
        {
            var rows = new List<PropertySummary>();
            if (decls == null) return rows;
            foreach (var decl in decls)
            {
                rows.Add(new PropertySummary
                {
                    Name = decl.Name,
                    Type = decl.Type,
                    Default = decl.Default,
                    Values = decl.Values,
                    Durable = decl.Durable == true,
                    Purpose = decl.Purpose,
                });
            }
            return rows;
        }

        private static HandTemplate TemplateOf(Hand hand, Box box)
        {
            if (string.IsNullOrEmpty(hand.Template)) return null;
            foreach (var t in box.HandTemplates)
            {
                if (t.Id == hand.Template) return t;
            }
            return null;
        }

        /// <summary>A hand's declared @hand state: a template instance inherits
        /// its template's declarations, a standalone hand declares its own:
        /// the same rule a flow's hand bags are built on.</summary>
        private static List<PropertyDecl> HandDecls(Hand hand, Box box)
        {
            var template = TemplateOf(hand, box);
            if (!string.IsNullOrEmpty(hand.Template)) return template?.Properties;
            return hand.Properties;
        }

        /// <summary>The hand's movable holes, in the bundle's own key order:
        /// every Chosen / rule-binding value that is a property reference
        /// rather than a tag. The group is looked up where the engine
        /// looks it up: the box's own groups and, for a box on the project map,
        /// the map's group, so the roaming character whose hole names a zone is
        /// reported rather than lost. A
        /// group id neither place holds is a bundle the engine refuses or cannot
        /// bind, and is skipped rather than reported under its raw id: the
        /// description speaks gameIds throughout.</summary>
        private static List<MovableHole> MovableHoles(Bundle bundle, Hand hand, Box box)
        {
            var filled = !string.IsNullOrEmpty(hand.Template) ? hand.Chosen : hand.Rule?.Bindings;
            var holes = new List<MovableHole>();
            if (filled == null) return holes;
            foreach (var pair in filled)
            {
                if (!Model.IsHoleRef(pair.Value)) continue;
                var group = Model.GroupsOfBox(bundle, box).Find(g => g.Id == pair.Key);
                if (group == null) continue;
                holes.Add(new MovableHole { Group = Model.EffectiveGameId(group), From = pair.Value });
            }
            return holes;
        }

        /// <summary>The effective slot cap, resolved the way the session
        /// resolves capacity: the hand's override, else the template's or
        /// rule's, else unbounded.</summary>
        private static double HandSlots(Hand hand, HandTemplate template)
        {
            if (hand.Slots.HasValue) return hand.Slots.Value;
            double? declared = !string.IsNullOrEmpty(hand.Template)
                ? template?.Slots
                : hand.Rule?.Slots;
            return declared ?? double.PositiveInfinity;
        }
    }
}
