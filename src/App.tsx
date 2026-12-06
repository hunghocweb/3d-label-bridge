import { useState } from 'react';
import { ActiveTab, Header } from './components/Header';
import { ConvertFeedbackState, ConvertWorkspace } from './components/ConvertWorkspace';
import { AppSimulatorView } from './components/AppSimulatorView';
import { RoundTripView } from './components/RoundTripView';
import { MatrixSuiteView } from './components/MatrixSuiteView';
import { AlgorithmSpecView } from './components/AlgorithmSpecView';
import { NuScenesSceneSummary } from './core/nuscenesDirectoryLoader';
import { ConversionResult, FormatId, KittiTrackingMedia } from './core/types';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('convert');
  const [sourceFormat, setSourceFormat] = useState<FormatId>('nuscenes');
  const [targetFormat, setTargetFormat] = useState<FormatId>('kitti_tracking');
  const [rawInput, setRawInput] = useState<string>('');
  const [kittiTrackingMedia, setKittiTrackingMedia] = useState<KittiTrackingMedia>();
  const [sidecarInput, setSidecarInput] = useState<string>('');
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [nuScenesList, setNuScenesList] = useState<NuScenesSceneSummary[]>([]);
  const [selectedSceneToken, setSelectedSceneToken] = useState<string>('');
  const [hasPcdSources, setHasPcdSources] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [convertFeedback, setConvertFeedback] = useState<ConvertFeedbackState | null>(null);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-5 sm:px-8 py-6">
        {activeTab === 'convert' && (
          <ConvertWorkspace
            sourceFormat={sourceFormat}
            targetFormat={targetFormat}
            rawInput={rawInput}
            sidecarInput={sidecarInput}
            onSourceFormatChange={setSourceFormat}
            onTargetFormatChange={setTargetFormat}
            onRawInputChange={(value) => {
              setRawInput(value);
              setKittiTrackingMedia(undefined);
            }}
            kittiTrackingMedia={kittiTrackingMedia}
            onKittiTrackingMediaChange={setKittiTrackingMedia}
            onSidecarInputChange={setSidecarInput}
            result={result}
            onConvertResult={setResult}
            nuScenesList={nuScenesList}
            onNuScenesListChange={setNuScenesList}
            selectedSceneToken={selectedSceneToken}
            onSelectedSceneTokenChange={setSelectedSceneToken}
            hasPcdSources={hasPcdSources}
            onHasPcdSourcesChange={setHasPcdSources}
            uploadStatus={uploadStatus}
            onUploadStatusChange={setUploadStatus}
            convertFeedback={convertFeedback}
            onConvertFeedbackChange={setConvertFeedback}
          />
        )}

        {activeTab === 'simulator' && (
          <AppSimulatorView
            workspaceRawInput={rawInput}
            workspaceSourceFormat={sourceFormat}
            workspaceResult={result}
            workspaceKittiTrackingMedia={kittiTrackingMedia}
          />
        )}

        {activeTab === 'roundtrip' && (
          <RoundTripView
            sourceFormat={sourceFormat}
            targetFormat={targetFormat}
            rawInput={rawInput}
          />
        )}

        {activeTab === 'matrix' && (
          <MatrixSuiteView
            rawInput={rawInput}
            sourceFormat={sourceFormat}
          />
        )}

        {activeTab === 'algorithm' && <AlgorithmSpecView />}
      </main>
    </div>
  );
}
