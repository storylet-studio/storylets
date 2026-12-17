// The lookups the engine builds from the bundle once, shared by every flow: cards, boxes, hands, templates
// and tag groups by id and gameId, and each quality's ladder of stages.

using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        // The bundle never changes under an engine, so these are built once.
        internal readonly OrderedMap<string, CardEntry> _cardsById = new OrderedMap<string, CardEntry>();
        /// <summary>Does ANY deck or card in the bundle share its copies across
        /// flows? False for most projects, and when it's false a deal skips the
        /// world's claim ledger entirely: a bundle that doesn't use a feature
        /// mustn't pay for it.</summary>
        internal bool _hasShared;
        internal readonly OrderedMap<string, CardEntry> _cardsByGameId = new OrderedMap<string, CardEntry>();
        internal readonly OrderedMap<string, Box> _boxesByGameId = new OrderedMap<string, Box>();
        internal readonly OrderedMap<string, Box> _boxesById = new OrderedMap<string, Box>();
        internal readonly OrderedMap<string, HandInBox> _handsById = new OrderedMap<string, HandInBox>();
        internal readonly OrderedMap<string, HandInBox> _handsByGameId = new OrderedMap<string, HandInBox>();
        internal readonly OrderedMap<string, HandTemplate> _templatesById = new OrderedMap<string, HandTemplate>();
        /// <summary>Every group by internal id. Box is null for the project
        /// map's group, which belongs to no box.</summary>
        internal readonly OrderedMap<string, (TagGroup Group, Box Box)> _groupsById = new OrderedMap<string, (TagGroup, Box)>();
        internal readonly HashSet<string> requiredGroups = new HashSet<string>();

        // Each quality's stages, from its declaration, so the same on either side.
        /// <summary>Each host scope's ladders, by token, then name.</summary>
        internal readonly Dictionary<string, Dictionary<string, List<string>>> _hostLadders = new Dictionary<string, Dictionary<string, List<string>>>();
        internal readonly Dictionary<string, List<string>> _storyLadders = new Dictionary<string, List<string>>();
        internal readonly Dictionary<string, Dictionary<string, List<string>>> _boxLadders = new Dictionary<string, Dictionary<string, List<string>>>();
        internal readonly Dictionary<string, Dictionary<string, List<string>>> _deckLadders = new Dictionary<string, Dictionary<string, List<string>>>();
        internal readonly Dictionary<string, Dictionary<string, List<string>>> _valueLadders = new Dictionary<string, Dictionary<string, List<string>>>();
        internal readonly Dictionary<string, Dictionary<string, List<string>>> _handLadders = new Dictionary<string, Dictionary<string, List<string>>>();
        internal bool _hasQualities;

        /// <summary>Index every box, group, deck, card, template and hand, then
        /// the project map's group. The owner index comes first: a tag gameId
        /// is only unique within its group, so the value scope's address
        /// segments are worked out across the whole bundle at once.</summary>
        private void IndexBundle(Bundle bundle)
        {
            IndexValueOwners(bundle);
            foreach (var box in bundle.Boxes)
            {
                _boxesById.Set(box.Id, box);
                _boxesByGameId.Set(Model.EffectiveGameId(box), box);
                _boxOwners.Add(box.Id, Model.EffectiveGameId(box));
                foreach (var group in box.TagGroups)
                {
                    _groupsById.Set(group.Id, (group, box));
                    if (group.Required) requiredGroups.Add(group.Id);
                }
                foreach (var deck in box.Decks)
                {
                    _deckOwners.Add(deck.Id, Model.EffectiveGameId(deck));
                    if (deck.Shared == true) _hasShared = true;
                    foreach (var card in deck.Cards)
                    {
                        var entry = new CardEntry { Card = card, Deck = deck, Box = box };
                        _cardsById.Set(card.Id, entry);
                        _cardsByGameId.Set(Model.EffectiveGameId(card), entry);
                        if (card.Shared == true) _hasShared = true;
                        if (CardIsDurable(card, deck))
                        {
                            (Dealing.CardIsShared(card, deck.Shared ?? false) ? _durableSharedCards : _durableFlowCards).Add(entry);
                        }
                    }
                }
                foreach (var template in box.HandTemplates) _templatesById.Set(template.Id, template);
                foreach (var hand in box.Hands)
                {
                    var entry = new HandInBox { Hand = hand, Box = box };
                    _handsById.Set(hand.Id, entry);
                    _handsByGameId.Set(Model.EffectiveGameId(hand), entry);
                    _handOwners.Add(hand.Id, Model.EffectiveGameId(hand));
                }
            }
            // The project map's group, by id like any group, so a hand's
            // binding, a filled hole and tag matching need no logic of their
            // own for it. Which boxes may NAME it is GroupInBox's business;
            // which may reference it at all, the bundle check settled.
            if (bundle.Map?.Group != null)
            {
                _groupsById.Set(bundle.Map.Group.Id, (bundle.Map.Group, null));
                if (bundle.Map.Group.Required) requiredGroups.Add(bundle.Map.Group.Id);
            }
        }

        /// <summary>Every quality's ladder of stages, by scope and owner, and
        /// whether the bundle has any qualities at all.</summary>
        private void BuildLadders()
        {
            Dictionary<string, List<string>> Grab(IEnumerable<ScopeDeclaration> decls)
            {
                var m = new Dictionary<string, List<string>>();
                if (decls != null)
                {
                    foreach (var d in decls)
                    {
                        if (d.Type == PropertyTypes.Quality && d.Stages != null) m[d.Name] = d.Stages;
                    }
                }
                if (m.Count > 0) _hasQualities = true;
                return m;
            }
            foreach (var spec in Model.BundleHostScopes(_bundle)) _hostLadders[spec.Token] = Grab(spec.Declarations);
            foreach (var pair in Grab(_bundle.Story.Properties)) _storyLadders[pair.Key] = pair.Value;
            foreach (var box in _bundle.Boxes)
            {
                _boxLadders[box.Id] = Grab(box.Properties);
                foreach (var deck in box.Decks) _deckLadders[deck.Id] = Grab(deck.Properties);
                foreach (var group in box.TagGroups)
                {
                    foreach (var tag in group.Tags) _valueLadders[tag.Id] = Grab(tag.Properties);
                }
                foreach (var hand in box.Hands) _handLadders[hand.Id] = Grab(HandDecls(hand));
            }
            // The zones, once, keyed by tag id like every other tag.
            if (_bundle.Map?.Group != null)
            {
                foreach (var tag in _bundle.Map.Group.Tags) _valueLadders[tag.Id] = Grab(tag.Properties);
            }
        }
    }
}
