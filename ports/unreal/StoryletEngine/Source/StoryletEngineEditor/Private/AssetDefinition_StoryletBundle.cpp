#include "AssetDefinition_StoryletBundle.h"
#include "StoryletBundle.h"

#define LOCTEXT_NAMESPACE "StoryletEngineEditor"

FText UAssetDefinition_StoryletBundle::GetAssetDisplayName() const
{
	return LOCTEXT("StoryletBundleAssetName", "Storylet Bundle");
}

FLinearColor UAssetDefinition_StoryletBundle::GetAssetColor() const
{
	// The Storylet Engine's amber.
	return FLinearColor(FColor(200, 144, 47));
}

TSoftClassPtr<UObject> UAssetDefinition_StoryletBundle::GetAssetClass() const
{
	return UStoryletBundle::StaticClass();
}

#undef LOCTEXT_NAMESPACE
