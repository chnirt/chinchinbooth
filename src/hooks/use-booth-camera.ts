import { useCallback, useEffect, useRef, useState } from "react";
import { MOBILE_BREAKPOINT } from "./use-mobile";

// Camera type enum
export enum CameraType {
  FRONT = "front",
  BACK = "back",
  BACK_ULTRA_WIDE = "back_ultra_wide",
  BACK_TELEPHOTO = "back_telephoto",
  EXTERNAL = "external",
  UNKNOWN = "unknown",
}

// Camera info interface
export interface CameraInfo {
  device: MediaDeviceInfo;
  type: CameraType;
}

function detectCameraType(
  device: MediaDeviceInfo,
  index: number,
  totalCameras: number,
  isMobile: boolean,
): CameraType {
  const label = device.label.toLowerCase();

  // Check for explicit keywords in the label
  if (label.includes("ultra") || label.includes("wide")) {
    return CameraType.BACK_ULTRA_WIDE;
  }

  if (label.includes("tele") || label.includes("zoom")) {
    return CameraType.BACK_TELEPHOTO;
  }

  if (
    label.includes("back") ||
    label.includes("rear") ||
    label.includes("environment")
  ) {
    return CameraType.BACK;
  }

  if (
    label.includes("front") ||
    label.includes("face") ||
    label.includes("user") ||
    label.includes("selfie")
  ) {
    return CameraType.FRONT;
  }

  // Heuristics for mobile devices
  if (isMobile) {
    // On mobile with multiple cameras
    if (totalCameras >= 3) {
      // First is usually main back, second is ultra-wide or telephoto, last is front
      if (index === 0) return CameraType.BACK;
      if (index === totalCameras - 1) return CameraType.FRONT;
      return index === 1
        ? CameraType.BACK_ULTRA_WIDE
        : CameraType.BACK_TELEPHOTO;
    } else if (totalCameras === 2) {
      // With 2 cameras, first is usually back, second is front
      return index === 0 ? CameraType.BACK : CameraType.FRONT;
    }
    // Single camera on mobile is usually front
    return CameraType.FRONT;
  }

  // For desktop/laptop
  if (index === 0 && totalCameras === 1) {
    // Built-in webcam
    return CameraType.FRONT;
  }

  // External cameras or additional cameras
  if (index > 0 || totalCameras > 1) {
    return CameraType.EXTERNAL;
  }

  return CameraType.UNKNOWN;
}

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

function getCameraError(error: unknown, isRetry: boolean) {
  if (error instanceof DOMException) {
    if (error.name === "NotFoundError") return "no-devices";
    if (error.name === "NotAllowedError") {
      return isRetry ? "blocked" : "access";
    }
  }

  console.warn("Unable to open camera:", error);
  return "access";
}

export function useBoothCamera(setMirrored: (mirrored: boolean) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const playbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [requestedDeviceId, setRequestedDeviceId] = useState<string>();
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const [currentCameraIndex, setCurrentCameraIndex] = useState(0);
  const [isCameraStarted, setIsCameraStarted] = useState(false);
  const [cameraError, setCameraError] = useState<
    "no-devices" | "access" | "blocked" | null
  >(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isRetrying, setIsRetrying] = useState(false);

  function retryCamera() {
    if (!cameraError || isRetrying) return;

    setIsRetrying(true);
    setRetryCount((count) => count + 1);
  }

  function selectCamera(index: number) {
    const device = cameras[index]?.device;
    if (device && index !== currentCameraIndex) {
      setRequestedDeviceId(device.deviceId);
    }
  }

  const clearPlaybackTimer = useCallback(() => {
    if (playbackTimer.current !== null) clearTimeout(playbackTimer.current);
    playbackTimer.current = null;
  }, []);

  const showStream = useCallback((video: HTMLVideoElement, stream: MediaStream) => {
    clearPlaybackTimer();
    video.muted = true;
    video.srcObject = stream;

    // Safari can grant access before the video starts producing frames.
    playbackTimer.current = setTimeout(() => {
      if (videoRef.current !== video || streamRef.current !== stream) return;
      stopTracks(stream);
      streamRef.current = null;
      video.srcObject = null;
      setCameraError("access");
    }, 8000);
    void video.play().catch(() => {
      // Autoplay can still succeed. The playing event or timeout resolves startup.
    });
  }, [clearPlaybackTimer]);

  const attachVideo = useCallback((video: HTMLVideoElement | null) => {
    clearPlaybackTimer();
    videoRef.current = video;
    if (video && streamRef.current) showStream(video, streamRef.current);
  }, [clearPlaybackTimer, showStream]);

  const onVideoPlaying = useCallback(() => {
    if (!streamRef.current || videoRef.current?.srcObject !== streamRef.current) return;
    clearPlaybackTimer();
    setIsCameraStarted(true);
  }, [clearPlaybackTimer]);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    let isStarting = false;

    function stopCamera() {
      requestId++;
      isStarting = false;
      clearPlaybackTimer();
      stopTracks(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setIsCameraStarted(false);
    }

    async function startCamera() {
      if (!active || isStarting || streamRef.current) return;
      isStarting = true;
      const id = ++requestId;
      const isMobile = window.innerWidth < MOBILE_BREAKPOINT;

      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            ...(requestedDeviceId
              ? { deviceId: { exact: requestedDeviceId } }
              : isMobile ? { facingMode: { ideal: "user" } } : {}),
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
        });
        if (id !== requestId) {
          stopTracks(stream);
          return;
        }

        streamRef.current = stream;
        const settings = stream.getVideoTracks()[0]?.getSettings();
        setMirrored(settings?.facingMode ? settings.facingMode === "user" : true);
        setCameraError(null);
        if (videoRef.current) showStream(videoRef.current, stream);

        // Enumerate while the first stream is live. Reopening the same camera
        // immediately after releasing a permission stream can stall on iOS.
        try {
          const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
            (device) => device.kind === "videoinput",
          );
          if (id !== requestId || streamRef.current !== stream) return;
          const detected = devices.map((device, index) => ({
            device,
            type: detectCameraType(device, index, devices.length, isMobile),
          }));
          const index = detected.findIndex(({ device }) =>
            device.deviceId === (settings?.deviceId || requestedDeviceId),
          );
          setCameras(detected);
          setCurrentCameraIndex(Math.max(0, index));
          if (!settings?.facingMode && index >= 0) {
            const type = detected[index].type;
            setMirrored(type === CameraType.FRONT || type === CameraType.UNKNOWN);
          }
        } catch (error) {
          console.warn("Unable to list cameras:", error);
        }
      } catch (error) {
        if (id !== requestId) return;
        setCameraError(getCameraError(error, retryCount > 0));
      } finally {
        if (id === requestId) {
          isStarting = false;
          setIsRetrying(false);
        }
      }
    }

    const syncVisibility = () => {
      if (document.visibilityState === "visible") {
        void startCamera();
      } else {
        stopCamera();
      }
    };

    queueMicrotask(() => {
      if (active) syncVisibility();
    });
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("pagehide", stopCamera);
    window.addEventListener("pageshow", syncVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pagehide", stopCamera);
      window.removeEventListener("pageshow", syncVisibility);
      stopCamera();
    };
  }, [clearPlaybackTimer, requestedDeviceId, retryCount, setMirrored, showStream]);

  return {
    videoRef,
    attachVideo,
    onVideoPlaying,
    cameras,
    currentCameraIndex,
    selectCamera,
    isCameraStarted,
    cameraError,
    retryCamera,
    isRetrying,
  };
}
