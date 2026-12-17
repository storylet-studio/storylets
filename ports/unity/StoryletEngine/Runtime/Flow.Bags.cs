// A flow's own property bags, registered in the game's registry under this flow's keys, and the property
// surface a flow offers: reading and writing by address, and listing the rows and bags. Every name is shared or
// per flow by its declaration, so a read is a union of the flow's bag and the shared one, and a write goes to
// whichever declares the name.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        /// <summary>Take this flow's bags out of the registry; with keep, their
        /// values wait there for the flow that replaces this one (a load into
        /// the game's registry). Idempotent.</summary>
        internal void ReleaseBags(bool keep)
        {
            foreach (var key in _registered) _engine._registry.Remove(key, keep);
            _registered.Clear();
        }

        /// <summary>The registry keys this flow holds right now.</summary>
        internal List<string> RegisteredKeys()
        {
            return new List<string>(_registered);
        }

        /// <summary>Register this flow's bags (again): at construction, and when a
        /// failed HotSwap hands them back. Each claims what the registry holds
        /// for it.</summary>
        internal void MountBags()
        {
            foreach (var pair in _bagKeys)
            {
                try { _engine._registry.MountOwned(pair.Key, pair.Value, Engine.OwnerLabel); }
                catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
                _registered.Add(pair.Key);
            }
        }

        /// <summary>One owned property owner's address, owner segment and
        /// all.</summary>
        private string Address(string kind, string id)
        {
            return _engine.AddressOf(kind, id);
        }

        /// <summary>Resolve a property address's owner segment to the internal
        /// id the stores are keyed by, saying so when the caller used the
        /// internal-id form: it resolves for THIS release and earns a
        /// diagnostic naming the address to move to, and the next lockstep
        /// release refuses it. Throws the caller's "no &lt;kind&gt; store" error
        /// when the segment names no owner at all, and the ambiguous-address
        /// refusal when a short-form value segment names a tag in more than
        /// one box.</summary>
        private string ResolveOwner(string kind, string segment, string name)
        {
            var id = _engine.OwnerOrThrow(kind, segment, name, out var legacy);
            if (legacy && Tracing)
            {
                Emit(new DiagnosticEvent
                {
                    Where = "property address",
                    Message = _engine.LegacyAddressMessage(kind, segment, name),
                });
            }
            return id;
        }

        /// <summary>The two bags one owner's properties live in: this flow's and
        /// the shared one. Story has no owner. Either may be null for an owner
        /// the build does not have.</summary>
        private (PropertyBag Own, PropertyBag Shared) HalvesOf(string kind, string ownerId)
        {
            return kind == "story"
                ? (_stores.Story, _engine._shared.Story)
                : (Engine.KindOf(_stores, kind).GetOrDefault(ownerId), Engine.KindOf(_engine._shared, kind).GetOrDefault(ownerId));
        }

        /// <summary>Whichever half declares the name (the routing a play's
        /// writes and the game's SetProperty share); throws naming the path
        /// when neither does.</summary>
        private static PropertyBag DeclaringBag((PropertyBag Own, PropertyBag Shared) halves, string name, string path)
        {
            var bag = halves.Own != null && halves.Own.Get(name) != null ? halves.Own
                : halves.Shared != null && halves.Shared.Get(name) != null ? halves.Shared
                : null;
            if (bag == null) throw new StoryletError($"no property at \"{path}\"");
            return bag;
        }

        /// <summary>THIS flow's bags with their address prefixes, for the state
        /// logger. The shared bags are the engine's ListBags. A load rebuilds
        /// the flows, so list them again after one.</summary>
        public List<BagMount> ListBags()
        {
            AssertOpen();
            var mounts = new List<BagMount> { new BagMount { Prefix = "story", Bag = _stores.Story } };
            foreach (var kind in Engine.OwnedScopes)
            {
                foreach (var pair in Engine.KindOf(_stores, kind))
                {
                    mounts.Add(new BagMount { Prefix = Address(kind, pair.Key), Bag = pair.Value });
                }
            }
            return mounts;
        }

        /// <summary>The flow's whole merged view as examiner rows: the host
        /// scopes read through their resolvers, then per scope the shared
        /// values and this flow's own. In bundle order: the host scopes (@world
        /// first when the bundle lists it first), story, then each box's, deck's,
        /// hand's and tag's.</summary>
        public List<PropertyRow> ListProperties()
        {
            AssertOpen();
            var rows = new List<PropertyRow>();
            _engine.AddHostRows(rows);
            void Add(string prefix, PropertyBag bag)
            {
                if (bag == null) return;
                foreach (var row in bag.Rows())
                {
                    rows.Add(new PropertyRow
                    {
                        Path = $"{prefix}.{row.Name}",
                        Name = row.Name,
                        Type = row.Type,
                        Value = row.Value,
                        Default = row.Default,
                        Values = row.Values,
                        Stages = row.Stages,
                        Writable = row.Writable,
                    });
                }
            }
            Add("story", _engine._shared.Story);
            Add("story", _stores.Story);
            void AddKind(string kind, OrderedMap<string, PropertyBag> shared, OrderedMap<string, PropertyBag> own)
            {
                var ids = new List<string>(shared.Keys);
                foreach (var id in own.Keys) if (!ids.Contains(id)) ids.Add(id);
                foreach (var id in ids)
                {
                    // Composed here rather than taken from the bag's own
                    // PathPrefix because one address covers the two bags a
                    // merged read unions. The owner segment is its gameId.
                    var address = Address(kind, id);
                    Add(address, shared.GetOrDefault(id));
                    Add(address, own.GetOrDefault(id));
                }
            }
            AddKind("box", _engine._shared.Box, _stores.Box);
            AddKind("deck", _engine._shared.Deck, _stores.Deck);
            AddKind("hand", _engine._shared.Hand, _stores.Hand);
            AddKind("value", _engine._shared.Value, _stores.Value);
            return rows;
        }

        /// <summary>Read by path: "world.x", "story.gold",
        /// "value.docks.danger", "box.village.heat", "deck.wares.n",
        /// "hand.the-elder.zone": the flow's merged view, routed by the
        /// declaration's sharing.
        ///
        /// The owner segment is the entity's GAMEID, the name it's called by
        /// everywhere else. Its internal id is accepted for this release
        /// and earns a DiagnosticEvent naming the address to move to; the next
        /// lockstep release refuses it.</summary>
        public ExprValue GetProperty(string path)
        {
            AssertOpen();
            path = Engine.PropertyPath(path);
            return PropertyAt(path.Split('.'), path);
        }

        /// <summary>GetProperty on a path already split; a null path is
        /// joined from the parts only for a refusal's message.</summary>
        private ExprValue PropertyAt(string[] parts, string path)
        {
            ExprValue value = null;
            var host = _engine.HostScopeOf(parts);
            if (host != null)
            {
                value = _engine.HostGet(host, parts[1]);
            }
            else if (_engine.IsOtherScope(parts))
            {
                // Another engine's game-wide scope (`patter.gold`).
                value = _engine._registry.Get(parts[0], parts[1]);
            }
            else if (parts.Length == 2 && parts[0] == "story")
            {
                value = _stores.Story.Get(parts[1]) ?? _engine._shared.Story.Get(parts[1]);
            }
            else if (parts.Length == 3 && Engine.IsOwnedKind(parts[0]))
            {
                var (own, shared) = HalvesOf(parts[0], ResolveOwner(parts[0], parts[1], parts[2]));
                if (own == null && shared == null) throw new StoryletError($"no {parts[0]} store \"{parts[1]}\"");
                value = own?.Get(parts[2]) ?? shared?.Get(parts[2]);
            }
            else
            {
                throw new StoryletError($"bad property path \"{path ?? string.Join(".", parts)}\"");
            }
            if (value == null) throw new StoryletError($"no property at \"{path ?? string.Join(".", parts)}\"");
            return value;
        }

        public void SetProperty(string path, ExprValue value)
        {
            AssertOpen();
            path = Engine.PropertyPath(path);
            var parts = path.Split('.');
            var host = _engine.HostScopeOf(parts);
            if (host != null)
            {
                _engine.CheckHostWrite(path, parts, null, value);
                if (!host.CanSet) throw new StoryletError($"@{host.Token} is read-only here: the host bound no write");
                _engine.HostSet(host, parts[1], value, isHost: true);
                return;
            }
            if (_engine.IsOtherScope(parts))
            {
                try { _engine._registry.Set(parts[0], parts[1], value, host: true); }
                catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
                return;
            }
            (PropertyBag Own, PropertyBag Shared) halves;
            string name;
            string ownerId = null;
            if (parts.Length == 2 && parts[0] == "story")
            {
                halves = HalvesOf("story", null);
                name = parts[1];
            }
            else if (parts.Length == 3 && Engine.IsOwnedKind(parts[0]))
            {
                ownerId = ResolveOwner(parts[0], parts[1], parts[2]);
                halves = HalvesOf(parts[0], ownerId);
                if (halves.Own == null && halves.Shared == null) throw new StoryletError($"no {parts[0]} store \"{parts[1]}\"");
                name = parts[2];
            }
            else
            {
                throw new StoryletError($"bad property path \"{path}\"");
            }
            _engine.CheckHostWrite(path, parts, ownerId, value);
            // The same routing a play's writes take (PlanBag), so the two can
            // never disagree about which half a name lives in.
            var bag = DeclaringBag(halves, name, path);
            // A host write: silent under the firing rule (no subscriber feedback
            // loop), visible to the bag's audit hook, and flagged HOST so a
            // Writable == false does not refuse the game its own value.
            bag.Set(name, value, silent: true, reason: "host setProperty", host: true);
        }
    }
}
