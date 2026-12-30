import { useCallback, useEffect, useState } from "react";
import { ConceptLesson } from "./components/ConceptLesson";
import type { Launch } from "./components/practiceStorage";
import { CourseHome } from "./components/CourseHome";
import { FreeSimulation } from "./components/FreeSimulation";
import { RaceSimulation } from "./components/RaceSimulation";
import { SimulationLesson } from "./components/SimulationLesson";
import {
  LESSON_BY_ID,
  type Confidence,
  type LessonId,
} from "./domain/lessons";
import {
  PROGRESS_STORAGE_KEY,
  parseProgress,
  recordAttempt,
  type CourseProgress,
} from "./domain/progress";

type AppRoute = LessonId | "free-sail" | "race-lab" | null;

const getRouteFromHash = (): AppRoute => {
  if (window.location.hash === "#free-sail") return "free-sail";
  if (window.location.hash === "#race-lab") return "race-lab";
  const match = window.location.hash.match(/^#lesson-(.+)$/);
  const id = match?.[1] as LessonId | undefined;
  return id && LESSON_BY_ID.has(id) ? id : null;
};

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => getRouteFromHash());
  const [launch, setLaunch] = useState<Launch>();
  const [initial] = useState(() => {
    try {
      return { data: parseProgress(window.localStorage.getItem(PROGRESS_STORAGE_KEY)), saved: true };
    } catch {
      return { data: parseProgress(null), saved: false };
    }
  });
  const [progress, setProgress] = useState<CourseProgress>(initial.data);
  const [saved, setSaved] = useState(initial.saved);
  const lesson = route && route !== "free-sail" && route !== "race-lab"
    ? LESSON_BY_ID.get(route) ?? null
    : null;
  const isFreeSimulation = route === "free-sail";
  const isRaceSimulation = route === "race-lab";

  useEffect(() => {
    const updateFromHash = () => {
      const next = getRouteFromHash();
      if (next !== "free-sail") setLaunch(undefined);
      setRoute(next);
    };
    window.addEventListener("hashchange", updateFromHash);
    return () => window.removeEventListener("hashchange", updateFromHash);
  }, []);

  const openLesson = useCallback((lessonId: LessonId) => {
    window.location.hash = `lesson-${lessonId}`;
    setRoute(lessonId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const openFreeSimulation = useCallback((options: Launch) => {
    setLaunch(options);
    window.location.hash = "free-sail";
    setRoute("free-sail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const openRaceSimulation = useCallback(() => {
    window.location.hash = "race-lab";
    setRoute("race-lab");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const openCourse = useCallback(() => {
    window.history.pushState(null, "", window.location.pathname);
    setLaunch(undefined);
    setRoute(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    // Another tab can finish a lesson while this one is suspended.
    const refresh = () => {
      if (!saved) return;
      try {
        setProgress(parseProgress(window.localStorage.getItem(PROGRESS_STORAGE_KEY)));
      } catch {
        setSaved(false);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === PROGRESS_STORAGE_KEY || event.key === null) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", refresh);
    };
  }, [saved]);

  const saveAttempt = useCallback((
    lessonId: LessonId,
    score: number,
    confidence: Confidence,
    diagnosis?: string,
  ) => {
    let latest = progress;
    try {
      if (saved) latest = parseProgress(window.localStorage.getItem(PROGRESS_STORAGE_KEY));
    } catch {
      setSaved(false);
    }
    const next = recordAttempt(latest, lessonId, score, confidence, diagnosis);
    setProgress(next);
    try {
      window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }, [progress, saved]);

  return (
    <>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        document.getElementById("main-content")?.focus();
      }}>本文へ移動</a>
      <div className="app">
        <header className="site-header">
          <div className="brand-lockup">
            <a data-dit-logo="" href="https://dit-lab.jp/" target="_blank" rel="noopener noreferrer">
              <img src={`${import.meta.env.BASE_URL}dit-lab.svg`} alt="Dit-Lab." />
            </a>
            <div className="brand-copy">
              <button type="button" className="brand" onClick={openCourse}>
                <strong>SHIFT</strong>
                <small>420 セーリング戦術練習</small>
              </button>
              <a data-dit-credit="header" href="https://dit-lab.jp/profile/" target="_blank" rel="noopener noreferrer">
                Created by Dit-Lab,(Daiki ITO)
              </a>
            </div>
          </div>
          {lesson || isFreeSimulation || isRaceSimulation ? (
            <div className="header-lesson-tools">
              <button type="button" className="back-to-course" onClick={openCourse}>← コース</button>
              <div className={isFreeSimulation || isRaceSimulation ? "lesson-number lesson-number--free" : "lesson-number"}>
                <span>{isFreeSimulation || isRaceSimulation ? "MODE" : "LESSON"}</span>
                <strong>{isRaceSimulation ? "RACE" : isFreeSimulation ? "SHIFT" : lesson?.number.toString().padStart(2, "0")}</strong>
              </div>
            </div>
          ) : (
            <nav aria-label="コース内を移動">
              <button onClick={() => document.querySelector<HTMLElement>(".lesson-index li button")?.focus()}>基礎レッスン</button>
              <button onClick={openRaceSimulation}>艇団練習</button>
            </nav>
          )}
          <button type="button" data-dit-theme-toggle="" aria-label="ダークモード" aria-pressed="false" />
        </header>

        <main id="main-content" tabIndex={-1}>
          {!lesson && !isFreeSimulation && !isRaceSimulation ? (
            <CourseHome
              saved={saved}
              progress={progress}
              onOpenLesson={openLesson}
              onOpenFreeSimulation={openFreeSimulation}
              onOpenRaceSimulation={openRaceSimulation}
            />
          ) : null}

          {lesson?.kind === "concept" ? (
            <ConceptLesson
              key={lesson.id}
              lesson={lesson}
              onRecord={saveAttempt}
              onOpenLesson={openLesson}
              onBack={openCourse}
            />
          ) : null}

          {lesson?.kind === "simulation" ? (
            <SimulationLesson
              key={lesson.id}
              lesson={lesson}
              onRecord={saveAttempt}
              onOpenLesson={openLesson}
              onBack={openCourse}
            />
          ) : null}

          {isFreeSimulation ? <FreeSimulation launch={launch} onBack={openCourse} /> : null}
          {isRaceSimulation ? <RaceSimulation onBack={openCourse} /> : null}
        </main>

        <footer className="site-footer">
          <div className="site-footer__notes">
            <p>420教育用モデル v0.4　｜　1艇身 = 4.2m</p>
            <p>判断の練習用です。実際の海面では波・潮・艇速差も考えます。</p>
          </div>
          <a data-dit-credit="footer" href="https://dit-lab.jp/profile/" target="_blank" rel="noopener noreferrer">
            Created by Dit-Lab,(Daiki ITO)
          </a>
        </footer>
      </div>
    </>
  );
}
