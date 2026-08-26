const STORAGE_KEY = "mysterious-island-phase1";

export interface Phase1Save {
  version: 1;
  introDone: boolean;
  backpackDone: boolean;
  photoSeen: boolean;
  campSeen: boolean;
  radioDone: boolean;
  forestEntered: boolean;
  mark0305Done: boolean;
  changedPhotoDone: boolean;
  nightDone: boolean;
  silhouetteDone: boolean;
  finalRadioDone: boolean;
  complete: boolean;
}

export function defaultPhase1Save(): Phase1Save {
  return {
    version: 1,
    introDone: false,
    backpackDone: false,
    photoSeen: false,
    campSeen: false,
    radioDone: false,
    forestEntered: false,
    mark0305Done: false,
    changedPhotoDone: false,
    nightDone: false,
    silhouetteDone: false,
    finalRadioDone: false,
    complete: false,
  };
}

export function loadPhase1Save(): Phase1Save {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPhase1Save();
    const parsed = JSON.parse(raw) as Partial<Phase1Save>;
    return {
      version: 1,
      introDone: !!parsed.introDone,
      backpackDone: !!parsed.backpackDone,
      photoSeen: !!parsed.photoSeen,
      campSeen: !!parsed.campSeen,
      radioDone: !!parsed.radioDone,
      forestEntered: !!parsed.forestEntered,
      mark0305Done: !!parsed.mark0305Done,
      changedPhotoDone: !!parsed.changedPhotoDone,
      nightDone: !!parsed.nightDone,
      silhouetteDone: !!parsed.silhouetteDone,
      finalRadioDone: !!parsed.finalRadioDone,
      complete: !!parsed.complete,
    };
  } catch {
    return defaultPhase1Save();
  }
}

export function persistPhase1Save(save: Phase1Save): void {
  const clean: Phase1Save = { ...defaultPhase1Save(), ...save, version: 1 };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}
