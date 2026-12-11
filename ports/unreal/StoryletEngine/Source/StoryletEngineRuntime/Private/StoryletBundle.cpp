#include "StoryletBundle.h"
#include "StoryletLog.h"

#include "StoryletCompiledBundle.h"
#include "StoryletJsonBridge.h"
#include "StoryletValueConvert.h"

#include "Storylets/DescribeBundle.h"
#include "Storylets/JsonParse.h"
#include "Storylets/JsonValue.h"
#include "UObject/Package.h" // GetTransientPackage() - not transitively available in the Game target
#include "UObject/AssetRegistryTagsContext.h" // FAssetRegistryTagsContext - the Game target has no AssetImportData.h to bring it in

#if WITH_EDITORONLY_DATA
#include "EditorFramework/AssetImportData.h"
#endif

using StoryletConvert::Std;
using StoryletConvert::Ue;
using StoryletConvert::PropertyTypeFrom;

UStoryletBundle* UStoryletBundle::LoadFromJsonString(const FString& Json, FString& OutError)
{
	UStoryletBundle* Bundle = NewObject<UStoryletBundle>(GetTransientPackage());
	Bundle->SourceJson = Json;
	if (!Bundle->Rebuild())
	{
		OutError = Bundle->LoadError;
		UE_LOG(LogStoryletEngine, Error, TEXT("Storylet Engine: failed to compile bundle - %s"), *OutError);
		return nullptr;
	}
	OutError.Reset();
	return Bundle;
}

bool UStoryletBundle::IsCompiled() const
{
	return Compiled.IsValid() && Compiled->Bundle != nullptr;
}

FString UStoryletBundle::GetProject() const
{
	if (!IsCompiled()) return FString();
	return Ue(Compiled->Bundle->content.project);
}

FString UStoryletBundle::GetBuildId() const
{
	if (!IsCompiled()) return FString();
	return Ue(Compiled->Bundle->content.hash);
}

namespace
{
	// The value, string and property-type crossings are StoryletValueConvert.h's,
	// shared with the engine and the world container; the scope kind is the
	// bundle description's alone.
	EStoryletScopeKind ScopeKindFrom(const std::string& S)
	{
		if (S == storylets::scopekind::Story) return EStoryletScopeKind::Story;
		if (S == storylets::scopekind::Box) return EStoryletScopeKind::Box;
		if (S == storylets::scopekind::Deck) return EStoryletScopeKind::Deck;
		if (S == storylets::scopekind::Hand) return EStoryletScopeKind::Hand;
		if (S == storylets::scopekind::Tag) return EStoryletScopeKind::Tag;
		if (S == storylets::scopekind::Host) return EStoryletScopeKind::Host;
		return EStoryletScopeKind::World;
	}
}

FStoryletBundleDescription UStoryletBundle::DescribeBundle() const
{
	FStoryletBundleDescription Out;
	if (!IsCompiled())
	{
		return Out;
	}
	const storylets::BundleDescription D = storylets::describeBundle(*Compiled->Bundle);

	Out.Identity.Schema = Ue(D.identity.schema);
	Out.Identity.Project = Ue(D.identity.project);
	Out.Identity.Version = Ue(D.identity.version);
	Out.Identity.Hash = Ue(D.identity.hash);
	Out.Identity.Metadata = Ue(D.identity.metadata);

	Out.Totals.Boxes = D.totals.boxes;
	Out.Totals.Decks = D.totals.decks;
	Out.Totals.Cards = D.totals.cards;
	Out.Totals.Hands = D.totals.hands;
	Out.Totals.Templates = D.totals.templates;
	Out.Totals.TagGroups = D.totals.tagGroups;

	for (const storylets::BoxSummary& B : D.boxes)
	{
		FStoryletBoxSummary Box;
		Box.GameId = Ue(B.gameId);
		Box.Title = Ue(B.title);
		Box.bUsesMap = B.usesMap;
		Box.bRankingSpecificity = B.rankingSpecificity;
		Box.bGameClock = B.gameClock;
		Box.TurnSeconds = B.turnSeconds.has_value() ? *B.turnSeconds : 0.0;
		Box.DurableCards = B.durableCards;
		for (const storylets::TagGroupSummary& G : B.tagGroups)
		{
			FStoryletTagGroupSummary Group;
			Group.GameId = Ue(G.gameId);
			for (const std::string& T : G.tags) Group.Tags.Add(Ue(T));
			Box.TagGroups.Add(MoveTemp(Group));
		}
		Box.Counts.Decks = B.counts.decks;
		Box.Counts.Cards = B.counts.cards;
		Box.Counts.Hands = B.counts.hands;
		Box.Counts.Templates = B.counts.templates;
		Box.Counts.TagGroups = B.counts.tagGroups;
		Out.Boxes.Add(MoveTemp(Box));
	}

	for (const storylets::HandSummary& H : D.hands)
	{
		FStoryletHandSummary Hand;
		Hand.GameId = Ue(H.gameId);
		Hand.Title = Ue(H.title);
		Hand.Box = Ue(H.box);
		Hand.Slots = H.slots;
		Hand.SlotsLabel = Ue(storylets::SlotsLabel(H.slots));
		Hand.Template = Ue(H.templateGameId);
		for (const storylets::MovableHole& M : H.movable)
		{
			FStoryletMovableHole Hole;
			Hole.Group = Ue(M.group);
			Hole.From = Ue(M.from);
			Hand.Movable.Add(MoveTemp(Hole));
		}
		Out.Hands.Add(MoveTemp(Hand));
	}

	for (const storylets::PropertyScopeSummary& S : D.properties)
	{
		FStoryletPropertyScope Scope;
		Scope.Scope = ScopeKindFrom(S.scope);
		Scope.Owner = Ue(S.owner);
		Scope.bOpaque = S.opaque;
		Scope.Box = Ue(S.box);
		Scope.Group = Ue(S.group);
		Scope.Label = Ue(storylets::ScopeLabel(S));
		for (const storylets::PropertySummary& P : S.properties)
		{
			FStoryletPropertySummary Row;
			Row.Name = Ue(P.name);
			Row.Type = PropertyTypeFrom(P.type);
			Row.Default = StoryletValueToUe(P.defaultValue);
			for (const std::string& V : P.values) Row.Values.Add(Ue(V));
			Row.bDurable = P.durable;
			Row.Purpose = Ue(P.purpose);
			Row.Label = Ue(storylets::PropertyLabel(P));
			Scope.Properties.Add(MoveTemp(Row));
		}
		Out.Properties.Add(MoveTemp(Scope));
	}

	// The project map: its group, the boxes on it, and any geometry carried.
	if (D.map.has_value())
	{
		const storylets::MapSummary& M = *D.map;
		Out.bHasMap = true;
		Out.Map.Group = Ue(M.group);
		for (const std::string& T : M.tags) Out.Map.Tags.Add(Ue(T));
		for (const std::string& B : M.boxes) Out.Map.Boxes.Add(Ue(B));
		Out.Map.Zones = M.zones;
		Out.Map.Backgrounds = M.backgrounds;
		for (const auto& Pair : M.sites)
		{
			FStoryletMapSites Sites;
			Sites.Box = Ue(Pair.first);
			Sites.Sites = Pair.second;
			Out.Map.Sites.Add(MoveTemp(Sites));
		}
	}
	return Out;
}

bool UStoryletBundle::Rebuild()
{
	Compiled.Reset();
	LoadError.Reset();

	storylets::JsonValue Tree;
	FString ParseError;
	if (!StoryletJsonToTree(SourceJson, Tree, ParseError))
	{
		LoadError = ParseError;
		return false;
	}
	// The schema tag is the bundle boundary rule: refuse a foreign blob, or a
	// bundle schema this runtime does not read, before handing it to the
	// loader. @0, @1 and @2 are all read (design/project-map-contract.md 2.4;
	// host scopes, 2026-10-28).
	const std::string Schema = Tree.strOr("schema");
	if (!storylets::IsSupportedBundleSchema(Schema))
	{
		LoadError = FString::Printf(TEXT("not a storylets bundle this runtime reads: schema \"%s\" (expected %s)"),
			UTF8_TO_TCHAR(Schema.c_str()), UTF8_TO_TCHAR(storylets::SupportedBundleSchemasText().c_str()));
		return false;
	}
	try
	{
		TPimplPtr<FStoryletCompiledBundle> NewCompiled = MakePimpl<FStoryletCompiledBundle>();
		NewCompiled->Bundle = storylets::ParseBundle(Tree);
		Compiled = MoveTemp(NewCompiled);
		return true;
	}
	catch (const std::exception& Ex)
	{
		LoadError = Ue(Ex.what());
		return false;
	}
}

void UStoryletBundle::GetAssetRegistryTags(FAssetRegistryTagsContext Context) const
{
	Super::GetAssetRegistryTags(Context);
#if WITH_EDITORONLY_DATA
	if (AssetImportData)
	{
		Context.AddTag(FAssetRegistryTag(SourceFileTagName(), AssetImportData->GetSourceData().ToJson(),
			FAssetRegistryTag::TT_Hidden));
	}
#endif
}

void UStoryletBundle::PostLoad()
{
	Super::PostLoad();
	if (!SourceJson.IsEmpty() && !Rebuild())
	{
		// A broken bundle still loads; the error stays readable on the asset.
		UE_LOG(LogStoryletEngine, Error, TEXT("Storylet Engine: bundle '%s' failed to compile - %s"),
			*GetName(), *LoadError);
	}
}

namespace
{
	storylets::OrderedMap<std::string, storylets::StoryletValue> FieldsFromUe(const TArray<FStoryletFieldEntry>& Fields)
	{
		storylets::OrderedMap<std::string, storylets::StoryletValue> Out;
		for (const FStoryletFieldEntry& E : Fields) Out.set(Std(E.Name), StoryletValueFromUe(E.Value));
		return Out;
	}

	TArray<FStoryletFieldEntry> FieldsToUe(const storylets::OrderedMap<std::string, storylets::StoryletValue>& Fields)
	{
		TArray<FStoryletFieldEntry> Out;
		for (const auto& Pair : Fields)
		{
			FStoryletFieldEntry Entry;
			Entry.Name = Ue(Pair.first);
			Entry.Value = StoryletValueToUe(Pair.second);
			Out.Add(MoveTemp(Entry));
		}
		return Out;
	}
}

TArray<FStoryletFieldEntry> UStoryletBundle::GetEffectiveCardFields(const FString& Box, const TArray<FStoryletFieldEntry>& Fields) const
{
	if (!IsCompiled()) return Fields;
	return FieldsToUe(storylets::EffectiveFields(storylets::FieldDecls(*Compiled->Bundle, Std(Box)), FieldsFromUe(Fields)));
}

TArray<FStoryletFieldEntry> UStoryletBundle::GetEffectiveOutcomeFields(const FString& Box, const TArray<FStoryletFieldEntry>& Fields) const
{
	if (!IsCompiled()) return Fields;
	return FieldsToUe(storylets::EffectiveFields(storylets::OutcomeFieldDecls(*Compiled->Bundle, Std(Box)), FieldsFromUe(Fields)));
}

bool UStoryletBundle::GetFieldDecl(const FString& Box, const FString& Field, bool bOutcomeField, FStoryletFieldDecl& OutDecl) const
{
	OutDecl = FStoryletFieldDecl();
	if (!IsCompiled()) return false;
	const std::vector<storylets::FieldDecl> Decls = bOutcomeField
		? storylets::OutcomeFieldDecls(*Compiled->Bundle, Std(Box))
		: storylets::FieldDecls(*Compiled->Bundle, Std(Box));
	const std::string Name = Std(Field);
	for (const storylets::FieldDecl& D : Decls)
	{
		if (D.name != Name) continue;
		OutDecl.Name = Ue(D.name);
		OutDecl.Type = Ue(D.type);
		if (D.values.has_value()) for (const std::string& V : *D.values) OutDecl.Values.Add(Ue(V));
		if (D.stages.has_value()) for (const std::string& S : *D.stages) OutDecl.Stages.Add(Ue(S));
		const storylets::StoryletValue Default = D.defaultOrTypeDefault();
		OutDecl.Default = StoryletValueToUe(Default);
		OutDecl.DefaultJson = Ue(Default.toJsonString());
		return true;
	}
	return false;
}

namespace
{
	/** A JSON scalar as a Storylet value: what the bundle loader reads a field's
	 *  value as. Nothing for a record, a map, a list holding anything but
	 *  strings, or null. */
	bool JsonToScalar(const storylets::JsonValue& V, storylets::StoryletValue& Out)
	{
		switch (V.type)
		{
			case storylets::JsonValue::Bool: Out = storylets::StoryletValue::Bool(V.b); return true;
			case storylets::JsonValue::Number: Out = storylets::StoryletValue::Num(V.num); return true;
			case storylets::JsonValue::String: Out = storylets::StoryletValue::Str(V.str); return true;
			case storylets::JsonValue::Array:
			{
				std::vector<std::string> Flags;
				for (const storylets::JsonValue& Item : V.arr)
				{
					if (!Item.isString()) return false;
					Flags.push_back(Item.str);
				}
				Out = storylets::StoryletValue::Flags(std::move(Flags));
				return true;
			}
			default: return false;
		}
	}

	const FStoryletExtensionValues* ExtensionNamed(const TArray<FStoryletExtensionValues>& Extensions, const FString& Extension)
	{
		return Extensions.FindByPredicate([&Extension](const FStoryletExtensionValues& E) { return E.Extension == Extension; });
	}
}

TArray<FStoryletExtensionEntry> UStoryletBundle::GetEffectiveExtensionValues(const FString& Kind, const FString& Extension,
	const TArray<FStoryletExtensionValues>& Extensions) const
{
	// The core's EffectiveFields over the neutral tree, done on the text: a
	// value the node sets crosses back exactly as it came, never re-printed.
	const FStoryletExtensionValues* Own = ExtensionNamed(Extensions, Extension);
	const TArray<FStoryletExtensionEntry> Values = Own ? Own->Values : TArray<FStoryletExtensionEntry>();
	if (!IsCompiled()) return Values;
	TArray<FStoryletExtensionEntry> Out;
	for (const storylets::ExtensionFieldDecl& D : storylets::ExtensionDecls(*Compiled->Bundle, Std(Extension), Std(Kind)))
	{
		const FString Name = Ue(D.name);
		if (const FStoryletExtensionEntry* Set = Values.FindByPredicate([&Name](const FStoryletExtensionEntry& E) { return E.Name == Name; }))
		{
			Out.Add(*Set);
		}
		else if (D.defaultValue.has_value())
		{
			FStoryletExtensionEntry Entry;
			Entry.Name = Name;
			Entry.Json = Ue(storylets::JsonText(*D.defaultValue));
			Out.Add(MoveTemp(Entry));
		}
	}
	for (const FStoryletExtensionEntry& E : Values)
	{
		if (!Out.ContainsByPredicate([&E](const FStoryletExtensionEntry& O) { return O.Name == E.Name; })) Out.Add(E);
	}
	return Out;
}

TArray<FStoryletExtensionValues> UStoryletBundle::ExtensionsOf(const FString& Kind, const FString& Address) const
{
	if (!IsCompiled()) return {};
	return StoryletExtensionsToUe(storylets::ExtensionsOf(*Compiled->Bundle, Std(Kind), Std(Address)));
}

bool UStoryletBundle::GetExtensionFieldDecl(const FString& Extension, const FString& Kind, const FString& Field,
	FStoryletFieldDecl& OutDecl) const
{
	OutDecl = FStoryletFieldDecl();
	if (!IsCompiled()) return false;
	const std::string Name = Std(Field);
	for (const storylets::ExtensionFieldDecl& D : storylets::ExtensionDecls(*Compiled->Bundle, Std(Extension), Std(Kind)))
	{
		if (D.name != Name) continue;
		OutDecl.Name = Ue(D.name);
		OutDecl.Type = Ue(D.type);
		if (D.values.has_value()) for (const std::string& V : *D.values) OutDecl.Values.Add(Ue(V));
		if (D.stages.has_value()) for (const std::string& S : *D.stages) OutDecl.Stages.Add(Ue(S));
		if (D.defaultValue.has_value())
		{
			OutDecl.DefaultJson = Ue(storylets::JsonText(*D.defaultValue));
			storylets::StoryletValue Scalar;
			if (JsonToScalar(*D.defaultValue, Scalar)) OutDecl.Default = StoryletValueToUe(Scalar);
		}
		return true;
	}
	return false;
}

bool UStoryletBundle::FindExtensionValue(const TArray<FStoryletExtensionValues>& Extensions, const FString& Extension,
	const FString& Field, FString& OutJson)
{
	OutJson.Reset();
	const FStoryletExtensionValues* Own = ExtensionNamed(Extensions, Extension);
	if (!Own) return false;
	const FStoryletExtensionEntry* Entry = Own->Values.FindByPredicate([&Field](const FStoryletExtensionEntry& E) { return E.Name == Field; });
	if (!Entry) return false;
	OutJson = Entry->Json;
	return true;
}

bool UStoryletBundle::ExtensionValueToScalar(const FString& Json, FStoryletValue& OutValue)
{
	OutValue = FStoryletValue();
	try
	{
		storylets::StoryletValue Scalar;
		if (!JsonToScalar(storylets::JsonParser(Std(Json)).parse(), Scalar)) return false;
		OutValue = StoryletValueToUe(Scalar);
		return true;
	}
	catch (const std::exception&)
	{
		return false;
	}
}
