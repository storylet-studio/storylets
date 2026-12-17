// describeBundle: the runtime half of the bundle inspector. Mirrors the JS runtime's describe.ts.
//
// A BUNDLE-level API, deliberately NOT a flow method: it answers the integrator's question ("I dropped a
// .storyletsc into my project, what may my game code call?") from the imported asset alone, with no engine,
// no state and no game running. That makes the boundary between game and engine visible: hands are what
// deal() takes, tag groups and tags are what peek() criteria are drawn from, and declared properties are
// what expressions read and a host may set. Card lists are deliberately absent: cards are the engine's
// business, and counts are the orientation an integrator needs.
//
// Everything is in bundle order, so the description is deterministic and every runtime renders the same
// rows in the same sequence. The property scopes are the static twin of Flow::listProperties(): the same
// stores, in the same order, before anything is made (a hand instance carries its template's declarations,
// as a flow's hand bags do).
//
// std-only, no UE includes: the UE layer converts to Blueprint structs at the
// UObject boundary (StoryletBundle.h / StoryletTypes.h).
#pragma once

#include <cmath>
#include <limits>
#include <optional>
#include <string>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/StoryletValue.h"

namespace storylets
{
    /** What bundle this is: the staleness/identity triple plus the schema tag. */
    struct BundleIdentity
    {
        /** The bundle schema tag ("storylets/bundle@1", or "@0" from before
         *  the project map). */
        std::string schema;
        /** content.project: the project name a save must agree with. */
        std::string project;
        /** content.version: the authored bundle version. */
        std::string version;
        /** content.hash: hash32 over the canonical source shards. */
        std::string hash;
        /** "full" | "stripped": whether authoring metadata (titles) survived. */
        std::string metadata;
    };

    /** One hole this hand fills from a property rather than with a tag: the
     *  hand MOVES when that property is written. `group` is the tag group's
     *  gameId, `from` the reference as authored. */
    struct MovableHole
    {
        std::string group;
        std::string from;
    };

    /** One hand: the deal() surface. gameId is the name deal() is called with. */
    struct HandSummary
    {
        std::string gameId;
        /** Empty when the hand has no title. */
        std::string title;
        /** The owning box's gameId (peek's first argument for the same stock). */
        std::string box;
        /** The effective slot cap: the hand's override, else its template's or
         *  rule's, else +infinity ("unbounded"). */
        double slots = std::numeric_limits<double>::infinity();
        /** The hand template's gameId; empty for a standalone (inline-rule) hand. */
        std::string templateGameId;
        /** The holes filled from a property, in bundle order; EMPTY when the
         *  hand has none, which is the ordinary case. It's the one thing about a
         *  hand its name can't say: writing that property moves the hand, and
         *  setProperty is the whole verb. */
        std::vector<MovableHole> movable;
    };

    /** One tag group and its tags, by gameId: the peek() criteria surface (a
     *  criteria entry is { group gameId: tag gameId }). */
    struct TagGroupSummary
    {
        std::string gameId;
        std::vector<std::string> tags;
    };

    /** Per-box counts: orientation, not inventory. */
    struct BoxCounts
    {
        int decks = 0;
        int cards = 0;
        int hands = 0;
        int templates = 0;
        int tagGroups = 0;
    };

    /** One box: identity, its ranking policy, its tag groups, and counts. */
    struct BoxSummary
    {
        std::string gameId;
        /** Empty when the box has no title. */
        std::string title;
        /** The box is on the project map: it may name the map's group in peek
         *  criteria beside its own tagGroups, which list the box's OWN groups
         *  only. */
        bool usesMap = false;
        /** The only per-box ranking policy. */
        bool rankingSpecificity = true;
        /** The GAME moves this box's clock, so a play advances nothing: an
         *  integrator reading a bundle needs it to know which boxes their host
         *  must tick. False is the ordinary box, whose clock a play moves. */
        bool gameClock = false;
        /** Set on a TIMED box: how long one of its turns lasts, so how often
         *  the host ticks it. Empty on the ordinary
         *  box and on a game clock with no seconds (the game's own beat). */
        std::optional<double> turnSeconds;
        /** How many cards in this box are DURABLE: their `redraw: never` spend
         *  outlives the run, so a server has to lift and restore it. Zero on the ordinary box. */
        int durableCards = 0;
        std::vector<TagGroupSummary> tagGroups;
        BoxCounts counts;
    };

    /** One declared property: what expressions read and what a host may set. */
    struct PropertySummary
    {
        std::string name;
        /** boolean / number / string / enum / flags. */
        std::string type;
        StoryletValue defaultValue;
        /** Enum / flags options, where declared. */
        std::vector<std::string> values;
        /** Declared DURABLE: the value survives a run, and a server lifts and
         *  restores it across one. False is the
         *  ordinary run-scoped property. */
        bool durable = false;
        std::string purpose;
    };

    /** The scope kinds a declaration block can belong to. Tag declarations
     *  compose into @hand for any ask that binds the tag. `host`
     *  is a host scope other than @world (`@player`), its token the owner. */
    namespace scopekind
    {
        inline const char* const World = "world";
        inline const char* const Host = "host";
        inline const char* const Story = "story";
        inline const char* const Box = "box";
        inline const char* const Deck = "deck";
        inline const char* const Hand = "hand";
        inline const char* const Tag = "tag";
    }

    /** One scope's declared properties. owner is the owning entity's gameId
     *  (empty for world / story), or a host scope's token; box names its box;
     *  group names a tag's group.
     *  A zone of the project map is a tag scope with a group and NO box: it
     *  belongs to none. */
    struct PropertyScopeSummary
    {
        std::string scope;
        std::string owner;
        /** A host scope that declares no names, so takes any (`world` or
         *  `host` only). False for every other scope. */
        bool opaque = false;
        /** Empty for world / story. */
        std::string box;
        /** Empty except on tag scopes. */
        std::string group;
        std::vector<PropertySummary> properties;
    };

    /** Whole-bundle counts: orientation, never card lists. */
    struct BundleTotals
    {
        int boxes = 0;
        int decks = 0;
        int cards = 0;
        int hands = 0;
        int templates = 0;
        int tagGroups = 0;
    };

    /** The project map: its group, which boxes are on it, and how much
     *  geometry the bundle carries.
     *
     *  Counts rather than the geometry itself: an inspector answers "what is
     *  in here", and a host that wants the polygons reads
     *  Bundle::map->geometry directly. The geometry counts are zero when the
     *  build didn't ask for geometry (`export.map`); the group is there
     *  regardless, because hands and cards reference it. */
    struct MapSummary
    {
        /** The zone group's gameId: the name an opted-in box's peek criteria use. */
        std::string group;
        /** Its tags (the zones), by gameId. */
        std::vector<std::string> tags;
        /** The opted-in boxes, by gameId, in bundle order. */
        std::vector<std::string> boxes;
        /** Drawn zones in the carried geometry. */
        int zones = 0;
        int backgrounds = 0;
        /** Box gameId -> placed hands standing on the map: where the kiosks
         *  are. Only boxes with a site have a key. */
        OrderedMap<std::string, int> sites;
    };

    /** What a bundle offers a host, read from the asset alone. */
    struct BundleDescription
    {
        BundleIdentity identity;
        BundleTotals totals;
        std::vector<BoxSummary> boxes;
        /** Every hand in the bundle, box by box: the deal() surface. */
        std::vector<HandSummary> hands;
        /** The host scopes in bundle order (world, and any others such as
         *  player), story, then per box: the box, its decks, its hands, its
         *  tags; then the project map's zones, once. Scopes that declare
         *  nothing are omitted (world and story always show, so their absence
         *  reads as "this bundle declares none"; an undeclared world shows
         *  first, empty). */
        std::vector<PropertyScopeSummary> properties;
        /** The project map, when the bundle has one. Empty is the bundle with
         *  no map at all. */
        std::optional<MapSummary> map;
    };

    /** The slot cap as the inspectors show it ("unbounded" for the uncapped
     *  hand). */
    inline std::string SlotsLabel(double slots)
    {
        return std::isinf(slots) ? std::string("unbounded") : StoryletValue::JsNumber(slots);
    }

    /** The scope label a declaration block files under ("world", "box box",
     *  "tag docks (zone)"). */
    inline std::string ScopeLabel(const PropertyScopeSummary& scope)
    {
        if (scope.scope == scopekind::World || scope.scope == scopekind::Story) return scope.scope;
        if (scope.scope == scopekind::Host) return scope.owner;
        std::string suffix = scope.group.empty() ? std::string() : " (" + scope.group + ")";
        return scope.scope + " " + scope.owner + suffix;
    }

    /** "name: type = default", plus enum/flags options where declared, plus
     *  "(durable)" where the value outlives a run. Nothing is added for
     *  the ordinary run-scoped property. */
    inline std::string PropertyLabel(const PropertySummary& p)
    {
        std::string options;
        if (!p.values.empty())
        {
            options = " [";
            for (size_t i = 0; i < p.values.size(); ++i)
            {
                if (i > 0) options += ", ";
                options += p.values[i];
            }
            options += "]";
        }
        const std::string durable = p.durable ? std::string(" (durable)") : std::string();
        return p.name + ": " + p.type + " = " + p.defaultValue.toJsonString() + options + durable;
    }

    namespace describedetail
    {
        inline std::vector<PropertySummary> Summarise(const std::vector<PropertyDecl>& decls)
        {
            std::vector<PropertySummary> rows;
            for (const PropertyDecl& decl : decls)
            {
                PropertySummary row;
                row.name = decl.name;
                row.type = decl.type;
                if (decl.defaultValue.has_value()) row.defaultValue = *decl.defaultValue;
                if (decl.values.has_value()) row.values = *decl.values;
                row.durable = decl.durable.value_or(false);
                row.purpose = decl.purpose;
                rows.push_back(std::move(row));
            }
            return rows;
        }

        inline const HandTemplate* TemplateOf(const Hand& hand, const Box& box)
        {
            if (hand.templateId.empty()) return nullptr;
            for (const HandTemplate& t : box.handTemplates)
            {
                if (t.id == hand.templateId) return &t;
            }
            return nullptr;
        }

        /** A hand's declared @hand state: a template instance inherits its
         *  template's declarations, a standalone hand declares its own: the
         *  rule a flow's hand bags are built on. */
        inline const std::vector<PropertyDecl>& HandDecls(const Hand& hand, const Box& box)
        {
            static const std::vector<PropertyDecl> none;
            if (!hand.templateId.empty())
            {
                const HandTemplate* t = TemplateOf(hand, box);
                return t ? t->properties : none;
            }
            return hand.properties;
        }

        /** The hand's movable holes, in the bundle's own key order: every
         *  `chosen` or rule-binding value that's a property reference rather
         *  than a tag. The group is looked up where the engine looks it up: the
         *  box's own groups and, for a box on the project map, the map's group,
         *  so the roaming character whose hole names a zone is reported rather
         *  than lost. A group id neither place holds is a bundle the engine
         *  refuses or can't bind, and is skipped rather than reported under its
         *  raw id:
         *  the description speaks gameIds throughout. */
        inline std::vector<MovableHole> MovableHoles(const Bundle& bundle, const Hand& hand, const Box& box)
        {
            std::vector<MovableHole> holes;
            const OrderedMap<std::string, std::string>* filled = nullptr;
            if (!hand.templateId.empty()) filled = &hand.chosen;
            else if (hand.rule) filled = &hand.rule->bindings;
            if (!filled) return holes;
            for (const auto& pair : *filled)
            {
                if (!IsHoleRef(pair.second)) continue;
                const TagGroup* group = nullptr;
                for (const TagGroup* g : GroupsOfBox(bundle, box)) { if (g->id == pair.first) { group = g; break; } }
                if (!group) continue;
                MovableHole hole;
                hole.group = EffectiveGameId(*group);
                hole.from = pair.second;
                holes.push_back(std::move(hole));
            }
            return holes;
        }

        /** The effective slot cap, resolved the way a flow resolves capacity: the hand's override, else the template's or rule's, else
         *  unbounded. */
        inline double HandSlots(const Hand& hand, const HandTemplate* templatePtr)
        {
            if (hand.slots.has_value()) return *hand.slots;
            std::optional<double> declared;
            if (!hand.templateId.empty())
            {
                if (templatePtr) declared = templatePtr->slots;
            }
            else if (hand.rule)
            {
                declared = hand.rule->slots;
            }
            return declared.has_value() ? *declared : std::numeric_limits<double>::infinity();
        }

        inline void Push(std::vector<PropertyScopeSummary>& out, const char* scope, const std::string& owner,
            const std::string& box, const std::string& group, const std::vector<PropertyDecl>& decls)
        {
            if (decls.empty()) return;
            PropertyScopeSummary s;
            s.scope = scope;
            s.owner = owner;
            s.box = box;
            s.group = group;
            s.properties = Summarise(decls);
            out.push_back(std::move(s));
        }

        inline int CardCount(const Box& box)
        {
            int cards = 0;
            for (const Deck& deck : box.decks) cards += static_cast<int>(deck.cards.size());
            return cards;
        }

        /** Durable cards: the card's own flag, else its deck's, the same
         *  inheritance `shared` has. */
        inline int DurableCardCount(const Box& box)
        {
            int durable = 0;
            for (const Deck& deck : box.decks)
            {
                for (const Card& card : deck.cards)
                {
                    if (card.durable.value_or(deck.durable.value_or(false))) durable += 1;
                }
            }
            return durable;
        }

        inline BoxSummary BoxSummaryOf(const Box& box)
        {
            BoxSummary summary;
            summary.gameId = EffectiveGameId(box);
            summary.title = box.title;
            summary.usesMap = box.usesMap;
            summary.rankingSpecificity = box.ranking.specificity;
            summary.gameClock = box.gameClock;
            summary.turnSeconds = box.turnSeconds;
            summary.durableCards = DurableCardCount(box);
            for (const TagGroup& group : box.tagGroups)
            {
                TagGroupSummary g;
                g.gameId = EffectiveGameId(group);
                for (const Tag& tag : group.tags) g.tags.push_back(EffectiveGameId(tag));
                summary.tagGroups.push_back(std::move(g));
            }
            summary.counts.decks = static_cast<int>(box.decks.size());
            summary.counts.cards = CardCount(box);
            summary.counts.hands = static_cast<int>(box.hands.size());
            summary.counts.templates = static_cast<int>(box.handTemplates.size());
            summary.counts.tagGroups = static_cast<int>(box.tagGroups.size());
            return summary;
        }

        inline HandSummary HandSummaryOf(const Bundle& bundle, const Hand& hand, const Box& box)
        {
            const HandTemplate* templatePtr = TemplateOf(hand, box);
            HandSummary h;
            h.gameId = EffectiveGameId(hand);
            h.title = hand.title;
            h.box = EffectiveGameId(box);
            h.slots = HandSlots(hand, templatePtr);
            if (templatePtr) h.templateGameId = EffectiveGameId(*templatePtr);
            h.movable = MovableHoles(bundle, hand, box);
            return h;
        }

        /** Every declaration block, in the order a flow lists its properties:
         *  the host scopes (with an empty @world when the bundle declares
         *  none), story, then each box's own, its decks', its hands' and its
         *  tags', then the project map's zones, once and after every box, as
         *  the engine builds their bags. A zone is a tag scope with no box,
         *  because it belongs to none. Empty blocks are left out, except the
         *  host scopes and story. */
        inline std::vector<PropertyScopeSummary> PropertyScopes(const Bundle& bundle)
        {
            std::vector<PropertyScopeSummary> out;
            if (!FindHostScope(bundle, "world"))
            {
                PropertyScopeSummary world;
                world.scope = scopekind::World;
                out.push_back(std::move(world));
            }
            for (const HostScopeSpec& spec : bundle.hostScopes)
            {
                PropertyScopeSummary host;
                host.scope = spec.token == "world" ? scopekind::World : scopekind::Host;
                if (spec.token != "world") host.owner = spec.token;
                host.opaque = spec.opaque;
                host.properties = Summarise(spec.declarations);
                out.push_back(std::move(host));
            }
            PropertyScopeSummary story;
            story.scope = scopekind::Story;
            story.properties = Summarise(bundle.story.properties);
            out.push_back(std::move(story));
            for (const Box& box : bundle.boxes)
            {
                const std::string boxGameId = EffectiveGameId(box);
                Push(out, scopekind::Box, boxGameId, boxGameId, "", box.properties);
                for (const Deck& deck : box.decks) Push(out, scopekind::Deck, EffectiveGameId(deck), boxGameId, "", deck.properties);
                for (const Hand& hand : box.hands) Push(out, scopekind::Hand, EffectiveGameId(hand), boxGameId, "", HandDecls(hand, box));
                for (const TagGroup& group : box.tagGroups)
                {
                    const std::string groupGameId = EffectiveGameId(group);
                    for (const Tag& tag : group.tags)
                    {
                        Push(out, scopekind::Tag, EffectiveGameId(tag), boxGameId, groupGameId, tag.properties);
                    }
                }
            }
            if (bundle.map.has_value())
            {
                const std::string group = EffectiveGameId(bundle.map->group);
                for (const Tag& tag : bundle.map->group.tags)
                {
                    Push(out, scopekind::Tag, EffectiveGameId(tag), "", group, tag.properties);
                }
            }
            return out;
        }

        inline MapSummary MapSummaryOf(const Bundle& bundle, const ProjectMap& map)
        {
            MapSummary summary;
            summary.group = EffectiveGameId(map.group);
            for (const Tag& tag : map.group.tags) summary.tags.push_back(EffectiveGameId(tag));
            for (const Box& box : bundle.boxes)
            {
                if (box.usesMap) summary.boxes.push_back(EffectiveGameId(box));
            }
            if (map.geometry.has_value())
            {
                summary.zones = static_cast<int>(map.geometry->zones.size());
                summary.backgrounds = static_cast<int>(map.geometry->backgrounds.size());
                for (const auto& pair : map.geometry->sites)
                {
                    summary.sites.set(pair.first, static_cast<int>(pair.second.size()));
                }
            }
            return summary;
        }
    }

    /** Describe a compiled bundle: the callable surface of an imported asset,
     *  with no engine needed. Bundle order throughout; the same shape every
     *  runtime returns. */
    inline BundleDescription describeBundle(const Bundle& bundle)
    {
        BundleDescription d;
        d.identity.schema = bundle.schema;
        d.identity.project = bundle.content.project;
        d.identity.version = bundle.content.version;
        d.identity.hash = bundle.content.hash;
        d.identity.metadata = bundle.metadata;
        for (const Box& box : bundle.boxes)
        {
            d.totals.boxes += 1;
            d.totals.decks += static_cast<int>(box.decks.size());
            d.totals.cards += describedetail::CardCount(box);
            d.totals.hands += static_cast<int>(box.hands.size());
            d.totals.templates += static_cast<int>(box.handTemplates.size());
            d.totals.tagGroups += static_cast<int>(box.tagGroups.size());
            d.boxes.push_back(describedetail::BoxSummaryOf(box));
            for (const Hand& hand : box.hands) d.hands.push_back(describedetail::HandSummaryOf(bundle, hand, box));
        }
        d.properties = describedetail::PropertyScopes(bundle);
        if (bundle.map.has_value())
        {
            d.totals.tagGroups += 1;
            d.map = describedetail::MapSummaryOf(bundle, *bundle.map);
        }
        return d;
    }
}
