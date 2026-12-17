// Property addresses. A property is addressed by its owner's gameId ("box.village.heat"), and a tag's values by
// the tag's gameId alone where that's unique ("value.docks.danger"), so the engine keeps an index from each
// address segment to the internal id the bags are keyed by.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>The owner segment of a property address, both ways round.
    ///
    /// GameId is the id the ADDRESS uses; Id is the internal id everything
    /// inside the engine is keyed by (the bags, the save envelope, the
    /// ladders). Both maps are built in bundle order and a repeated gameId does
    /// NOT overwrite the first: box, hand and card gameIds are unique
    /// bundle-wide, but a TAG's is unique only within its group, and a group's
    /// only within its box, so two boxes may each name a tag "docks".
    /// "value.docks" names the first of the two, and the second stays reachable
    /// by its internal id, which is the one part of the internal-id form that
    /// can't be retired with the rest.</summary>
    internal sealed class OwnerIndex
    {
        /// <summary>Internal id -> the owner segment an address prints.</summary>
        public readonly Dictionary<string, string> GameId = new Dictionary<string, string>();
        /// <summary>Owner segment -> internal id; first in bundle order wins.</summary>
        public readonly Dictionary<string, string> Id = new Dictionary<string, string>();
        /// <summary>A short form more than one owner answers to -> the
        /// qualified candidates, in bundle order. Only the value scope can
        /// have one (a tag's gameId is unique within its group alone), and it
        /// is REFUSED rather than resolved to the first.</summary>
        public readonly Dictionary<string, List<string>> Repeated = new Dictionary<string, List<string>>();
        /// <summary>A box-qualified segment that names a project-map zone
        /// ("box/quay") -> the zone's own segment ("quay"), the one an address
        /// must use instead. Value scope only, and REFUSED: the zone belongs to
        /// no box. One entry per box and
        /// zone, so a refusal names the address that works without working it
        /// out again.</summary>
        public readonly Dictionary<string, string> ZoneQualified = new Dictionary<string, string>();

        public void Add(string id, string gameId)
        {
            GameId[id] = gameId;
            if (!Id.ContainsKey(gameId)) Id[gameId] = id;
        }
    }

    public sealed partial class Engine
    {
        /// <summary>The owner segment of a property address, both ways round,
        /// for the four OWNED scopes: the ones whose address carries an owner
        /// segment. "story" has no owner and
        /// "world" is the host's.</summary>
        private readonly OwnerIndex _boxOwners = new OwnerIndex();
        private readonly OwnerIndex _deckOwners = new OwnerIndex();
        private readonly OwnerIndex _handOwners = new OwnerIndex();
        private readonly OwnerIndex _valueOwners = new OwnerIndex();

        private OwnerIndex Owners(string kind)
        {
            switch (kind)
            {
                case "box": return _boxOwners;
                case "deck": return _deckOwners;
                case "hand": return _handOwners;
                default: return _valueOwners;
            }
        }

        /// <summary>One owned property owner's ADDRESS, owner segment and all:
        /// "box.village". The stores, the save envelope and the ladders stay
        /// keyed by internal id (a save must survive a rename, which is the
        /// whole reason ids exist), so this is the one place the two
        /// vocabularies meet, and it is a formatter, never a lookup key. An
        /// owner the build no longer has (a save that outlived an edit) keeps
        /// the id it arrived with: there is no gameId left to give it, which is
        /// the rule a load report's evictions have always used.</summary>
        internal string AddressOf(string kind, string id)
        {
            return Owners(kind).GameId.TryGetValue(id, out var gameId) ? $"{kind}.{gameId}" : $"{kind}.{id}";
        }

        /// <summary>Resolve a property address's owner segment to the internal
        /// id the stores are keyed by. <c>legacy</c> says the caller used the
        /// older form (an internal id where a gameId belongs), which resolves for
        /// THIS release and earns a diagnostic; the next lockstep release
        /// refuses it, in every scope including "value". False when the segment
        /// names no owner at all, which is the caller's "no &lt;kind&gt; store"
        /// error, and false too for an ambiguous short form, which is
        /// deliberately not in the Id map: see OwnerOrThrow.</summary>
        internal bool TryResolveOwner(string kind, string segment, out string id, out bool legacy)
        {
            var owners = Owners(kind);
            if (owners.Id.TryGetValue(segment, out id)) { legacy = false; return true; }
            // A gameId that equals its id took the branch above, so anything
            // reaching here and known as an id is genuinely the old spelling.
            if (owners.GameId.ContainsKey(segment)) { id = segment; legacy = true; return true; }
            id = null;
            legacy = false;
            return false;
        }

        /// <summary>Resolve or refuse: the two refusals every property address
        /// shares, in one place, so the engine's own surface and a flow's
        /// answer with the same words.</summary>
        internal string OwnerOrThrow(string kind, string segment, string name, out bool legacy)
        {
            List<string> candidates;
            if (Owners(kind).Repeated.TryGetValue(segment, out candidates))
            {
                throw new StoryletError(AmbiguousAddressMessage(segment, name, candidates));
            }
            // A box-qualified form of a project-map zone: never accepted,
            // because the zone belongs to no box.
            string zone;
            if (Owners(kind).ZoneQualified.TryGetValue(segment, out zone))
            {
                throw new StoryletError(ZoneQualifiedAddressMessage(segment, zone, name));
            }
            string id;
            if (!TryResolveOwner(kind, segment, out id, out legacy))
            {
                throw new StoryletError($"no {kind} store \"{segment}\"");
            }
            return id;
        }

        /// <summary>What an ambiguous short-form value address is told: the
        /// candidates, in full, because "that names two tags" without them
        /// leaves a host reading a bundle it did not write to find out which
        /// boxes.</summary>
        internal string AmbiguousAddressMessage(string segment, string name, List<string> candidates)
        {
            var forms = new List<string>();
            foreach (var q in candidates) forms.Add($"\"value.{q}.{name}\"");
            var list = forms.Count <= 1
                ? (forms.Count == 1 ? forms[0] : "")
                : string.Join(", ", forms.GetRange(0, forms.Count - 1).ToArray()) + " or " + forms[forms.Count - 1];
            return $"\"value.{segment}.{name}\" names a tag in {candidates.Count} boxes; write {list}";
        }

        /// <summary>What a box-qualified address naming a project-map zone is
        /// told: why the form is wrong, and the address that works.</summary>
        internal static string ZoneQualifiedAddressMessage(string segment, string zone, string name)
        {
            return $"\"value.{segment}.{name}\": \"{zone}\" is a zone of the project map, which belongs to no box; "
                + $"write \"value.{zone}.{name}\"";
        }

        /// <summary>The value scope's index, whole: the segment each tag
        /// PRINTS, every segment an address ACCEPTS, the gameIds that need
        /// qualifying, and the box-qualified forms of the project map's zones,
        /// which are refused.
        ///
        /// Every other owned scope names its owner with a gameId that is unique
        /// across the bundle. A TAG's is unique only within its group, and a
        /// group's only within its box, so two boxes may each name a tag
        /// "docks" (as ordinary as two boxes each having a "zone" group), and
        /// "value.docks.danger" then names two stores. The address is
        /// "value.&lt;boxGameId&gt;/&lt;tagGameId&gt;.&lt;name&gt;" wherever that
        /// happens, with the slash INSIDE the owner segment so the address
        /// still splits into three on the dot. The qualified form is always
        /// accepted; the short form is accepted while one tag carries the
        /// gameId and refused when more do. Built from the whole bundle rather
        /// than tag by tag, because whether a tag's own gameId is enough is a
        /// question about the OTHER boxes.</summary>
        private void IndexValueOwners(Bundle bundle)
        {
            var ids = new List<string>();
            var gameIds = new List<string>();
            var qualified = new List<string>();
            foreach (var box in bundle.Boxes)
            {
                var boxGameId = Model.EffectiveGameId(box);
                foreach (var group in box.TagGroups)
                {
                    foreach (var tag in group.Tags)
                    {
                        var gameId = Model.EffectiveGameId(tag);
                        ids.Add(tag.Id);
                        gameIds.Add(gameId);
                        qualified.Add(boxGameId + "/" + gameId);
                    }
                }
            }
            // Distinct qualified forms per gameId. Distinct rather than a
            // count: two groups in ONE box may also name a tag the same way,
            // and a refusal that offered the same address twice would be no
            // help at all. That last case is closed at the source rather than
            // here: the compiler warns that a tag gameId must be unique within
            // its box, across all of that box's groups. Until it refuses one,
            // the first in bundle order answers.
            var forms = new Dictionary<string, List<string>>();
            for (var i = 0; i < ids.Count; i++)
            {
                List<string> list;
                if (!forms.TryGetValue(gameIds[i], out list))
                {
                    list = new List<string>();
                    forms[gameIds[i]] = list;
                }
                if (!list.Contains(qualified[i])) list.Add(qualified[i]);
            }
            for (var i = 0; i < ids.Count; i++)
            {
                var candidates = forms[gameIds[i]];
                var ambiguous = candidates.Count > 1;
                _valueOwners.GameId[ids[i]] = ambiguous ? qualified[i] : gameIds[i];
                if (!_valueOwners.Id.ContainsKey(qualified[i])) _valueOwners.Id[qualified[i]] = ids[i];
                if (!ambiguous && !_valueOwners.Id.ContainsKey(gameIds[i])) _valueOwners.Id[gameIds[i]] = ids[i];
                if (ambiguous) _valueOwners.Repeated[gameIds[i]] = candidates;
            }
            // The zones, after the box tags and never in Repeated: a zone has
            // no qualified form, so it prints and is accepted as
            // "value.<zone>.<name>" whichever boxes use it. A zone whose gameId
            // a box tag also uses is a bundle refused at construction, so the
            // "first wins" guard below never decides anything for a bundle
            // that loads.
            if (bundle.Map?.Group == null) return;
            foreach (var tag in bundle.Map.Group.Tags)
            {
                var gameId = Model.EffectiveGameId(tag);
                _valueOwners.GameId[tag.Id] = gameId;
                if (!_valueOwners.Id.ContainsKey(gameId)) _valueOwners.Id[gameId] = tag.Id;
                foreach (var box in bundle.Boxes)
                {
                    _valueOwners.ZoneQualified[Model.EffectiveGameId(box) + "/" + gameId] = gameId;
                }
            }
        }

        /// <summary>What a legacy address is told. It NAMES the address to move
        /// to, because "that form is deprecated" without the replacement leaves
        /// a host grepping a bundle for ids it never chose.</summary>
        internal string LegacyAddressMessage(string kind, string segment, string name)
        {
            return $"\"{kind}.{segment}.{name}\" names the {kind} by its internal id; "
                + $"write \"{AddressOf(kind, segment)}.{name}\". "
                + "The internal-id form is refused after the next release.";
        }
    }
}
