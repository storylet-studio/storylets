// The engine's own shapes, shared by the engine and its flows but never handed to a game: where a card or a
// hand sits in the bundle, one side's declarations, and one side's bags.

using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>A card with the deck and box it's in.</summary>
    internal sealed class CardEntry
    {
        public Card Card;
        public Deck Deck;
        public Box Box;
    }

    /// <summary>A hand with the box it's in.</summary>
    internal sealed class HandInBox
    {
        public Hand Hand;
        public Box Box;
    }

    /// <summary>One side's five declaration lists, keyed by owner id where the
    /// scope has owners. The bags are built from these; so is the load report's
    /// answer to "what does this build declare that the save does not
    /// carry".</summary>
    internal sealed class DeclSet
    {
        public List<PropertyDecl> Story = new List<PropertyDecl>();
        public OrderedMap<string, List<PropertyDecl>> Box = new OrderedMap<string, List<PropertyDecl>>();
        public OrderedMap<string, List<PropertyDecl>> Deck = new OrderedMap<string, List<PropertyDecl>>();
        public OrderedMap<string, List<PropertyDecl>> Hand = new OrderedMap<string, List<PropertyDecl>>();
        public OrderedMap<string, List<PropertyDecl>> Value = new OrderedMap<string, List<PropertyDecl>>();

        public OrderedMap<string, List<PropertyDecl>> Kind(string kind)
        {
            switch (kind)
            {
                case "box": return Box;
                case "deck": return Deck;
                case "hand": return Hand;
                default: return Value;
            }
        }
    }

    /// <summary>One side's five sets of bags: shared on the engine, per flow
    /// on each flow.</summary>
    internal sealed class Partition
    {
        public PropertyBag Story;
        public OrderedMap<string, PropertyBag> Box = new OrderedMap<string, PropertyBag>();
        public OrderedMap<string, PropertyBag> Deck = new OrderedMap<string, PropertyBag>();
        public OrderedMap<string, PropertyBag> Hand = new OrderedMap<string, PropertyBag>();
        public OrderedMap<string, PropertyBag> Value = new OrderedMap<string, PropertyBag>();
    }
}
