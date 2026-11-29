// The .storyletsc importer as the editor sees it: the asset keeps its source file (AssetImportData), and a
// reimport reads that file again. The Content Browser offers Reimport only when the bundle's
// type says it's imported and the asset registry names its source file, so both are checked through the
// same calls its menu makes.
//
// The bundle is deliberately not valid JSON: a broken bundle still imports (and carries its LoadError),
// which keeps this test about the importer, not the bundle format. Its two errors are expected.
//
// Headless:
//   <UE>/Engine/Binaries/Mac/UnrealEditor StoryletEngineDemo.uproject \
//     -ExecCmds="Automation RunTests StoryletEngine.BundleImport; Quit" -unattended -nullrhi -nosplash

#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS

#include "StoryletBundle.h"
#include "../StoryletBundleFactory.h"
#include "AssetDefinition.h"
#include "AssetDefinitionRegistry.h"
#include "AssetRegistry/AssetData.h"
#include "AssetToolsModule.h"
#include "IAssetTypeActions.h"
#include "EditorFramework/AssetImportData.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "UObject/Package.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FStoryletBundleImportTest,
	"StoryletEngine.BundleImport",
	EAutomationTestFlags::EditorContext | EAutomationTestFlags::ProductFilter)

bool FStoryletBundleImportTest::RunTest(const FString& Parameters)
{
	// The import and the reimport each read a broken bundle, and the factory says so both times.
	AddExpectedErrorPlain(TEXT("with errors"), EAutomationExpectedErrorFlags::Contains, 2);

	const FString Dir = FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::AutomationTransientDir(), TEXT("StoryletBundleImport")));
	const FString Source = FPaths::Combine(Dir, TEXT("import-test.storyletsc"));
	FFileHelper::SaveStringToFile(TEXT("{ first, not json"), *Source);

	UStoryletBundleFactory* Factory = NewObject<UStoryletBundleFactory>();
	bool bCanceled = false;
	UObject* Imported = Factory->ImportObject(UStoryletBundle::StaticClass(), GetTransientPackage(),
		TEXT("StoryletBundleImportTest"), RF_Transient, Source, nullptr, bCanceled);
	UStoryletBundle* Bundle = Cast<UStoryletBundle>(Imported);

	bool bOk = TestNotNull(TEXT("the import made a bundle"), Bundle);
	if (Bundle)
	{
		TestEqual(TEXT("the bundle holds the file's text"), Bundle->SourceJson, FString(TEXT("{ first, not json")));
		TestFalse(TEXT("a broken bundle says why"), Bundle->LoadError.IsEmpty());
		if (TestNotNull(TEXT("the bundle has import data"), Bundle->AssetImportData.Get()))
		{
			TestEqual(TEXT("it keeps its source file"),
				FPaths::ConvertRelativePathToFull(Bundle->AssetImportData->GetFirstFilename()), Source);
		}

		// What the Content Browser's menu asks before it shows the Imported Asset commands.
		const TSharedPtr<IAssetTypeActions> Actions =
			FAssetToolsModule::GetModule().Get().GetAssetTypeActionsForClass(UStoryletBundle::StaticClass()).Pin();
		if (TestTrue(TEXT("the bundle has a Content Browser type"), Actions.IsValid()))
		{
			TestTrue(TEXT("its type says it's an imported asset, so the menu shows Reimport"), Actions->IsImportedAsset());
			TestEqual(TEXT("its type is named Storylet Bundle"), Actions->GetName().ToString(), FString(TEXT("Storylet Bundle")));
		}
		// And what enables those commands: the source file, read from the bundle's registry tags.
		const UAssetDefinition* Definition = UAssetDefinitionRegistry::Get()->GetAssetDefinitionForClass(UStoryletBundle::StaticClass());
		if (TestNotNull(TEXT("the bundle has an asset definition"), Definition))
		{
			const FAssetData AssetData(Bundle);
			FAssetSourceFilesArgs SourceArgs;
			SourceArgs.Assets = MakeArrayView(&AssetData, 1);
			TArray<FString> Resolved;
			Definition->GetSourceFiles(SourceArgs, [&Resolved](const FAssetSourceFilesResult& Result)
			{
				Resolved.Add(Result.FilePath);
				return true;
			});
			TestEqual(TEXT("the registry names its source file"),
				Resolved.Num() == 1 ? FPaths::ConvertRelativePathToFull(Resolved[0]) : FString(), Source);
		}

		TArray<FString> Paths;
		TestTrue(TEXT("it can be reimported"), Factory->CanReimport(Bundle, Paths));
		TestEqual(TEXT("from its source file"), Paths.Num() == 1 ? FPaths::ConvertRelativePathToFull(Paths[0]) : FString(), Source);

		FFileHelper::SaveStringToFile(TEXT("{ second, still not json"), *Source);
		TestEqual(TEXT("the reimport succeeds"), Factory->Reimport(Bundle), EReimportResult::Succeeded);
		TestEqual(TEXT("the reimport read the file again"), Bundle->SourceJson, FString(TEXT("{ second, still not json")));

		UStoryletBundle* NoSource = NewObject<UStoryletBundle>(GetTransientPackage(), NAME_None, RF_Transient);
		TestEqual(TEXT("a bundle with no source file can't be reimported"), Factory->Reimport(NoSource), EReimportResult::Failed);
	}

	IFileManager::Get().DeleteDirectory(*Dir, false, true);
	return bOk;
}

#endif
