import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { PrimaryButton } from './PrimaryButton';
import type { ScreenName } from './Sidebar';

export interface TourStep {
  /** Hash-route screen this step is anchored to. */
  screen: ScreenName;
  /** Selector for the spotlight target, resolved on the step's screen. */
  targetSelector: string;
  stepTitle: string;
  body: string;
  /** Stay on this screen for the next step too. */
  sameScreenNext?: boolean;
}

export interface OnboardingTourProps {
  open: boolean;
  onComplete: () => void;
  onNavigate: (screen: ScreenName) => void;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    screen: 'overview',
    targetSelector: '#overview h1',
    stepTitle: 'Welcome to the xREA Citadel',
    body:
      'xREA scans your project for leaked secrets, vulnerabilities, and logic flaws, then seals it against reverse engineering. This quick tour shows the way around.',
  },
  {
    screen: 'overview',
    targetSelector: '#overview [aria-label="Scan project"]',
    stepTitle: 'Scan a project',
    body:
      'Start here. A full scan surfaces secrets, vulnerable dependencies, and logic flags. Every other screen builds on these results.',
    sameScreenNext: true,
  },
  {
    screen: 'results',
    targetSelector: '#results h1',
    stepTitle: 'Review findings',
    body:
      'Every finding lands here, grouped by severity. Select findings to carry them into a logic pass or protection.',
  },
  {
    screen: 'logic',
    targetSelector: '#logic h1',
    stepTitle: 'Logic review with an LLM',
    body:
      'An optional deep pass: a local or cloud model reviews suspicious code paths. Cloud models need an API key in Settings plus per-project consent here.',
  },
  {
    screen: 'protect',
    targetSelector: '#protect h1',
    stepTitle: 'Protect the build',
    body:
      'Seal selected findings and harden the shipped build with string encoding, identifier renaming, and control-flow defences.',
  },
  {
    screen: 'reports',
    targetSelector: '#reports h1',
    stepTitle: 'Track run history',
    body:
      'Every scan, logic pass, and protection build is recorded with its exposure score, so you can show the trend over time.',
  },
  {
    screen: 'settings',
    targetSelector: '#settings h1',
    stepTitle: 'Configure your workspace',
    body:
      'Default provider and model, protection preset, and CI gates live here. API keys are stored in Windows Credential Manager, never in plain config.',
  },
  {
    screen: 'settings',
    targetSelector: '#settings h1',
    stepTitle: 'You are ready',
    body:
      'That is the whole loop: scan, review, protect, report. Replay this tour anytime from Settings.',
    sameScreenNext: true,
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const MAX_TOOLTIP_WIDTH = 360;
const TOOLTIP_GAP = 12;

function tooltipPositionFor(rect: Rect): { top: number; left: number } {
  const below = rect.top + rect.height + TOOLTIP_GAP;
  const useBelow = below + 240 < window.innerHeight;
  const top = useBelow ? below : Math.max(rect.top - TOOLTIP_GAP - 240, TOOLTIP_GAP);
  let left = rect.left + rect.width / 2 - MAX_TOOLTIP_WIDTH / 2;
  left = Math.max(
    TOOLTIP_GAP,
    Math.min(left, window.innerWidth - MAX_TOOLTIP_WIDTH - TOOLTIP_GAP),
  );
  return { top, left };
}

/**
 * First-run spotlight tour styled with the stitch Parchment & Oxblood
 * tokens: the overlay dims the shell, cuts a rounded hole around the target,
 * and a parchment card explains each screen next to it.
 */
export function OnboardingTour({
  open,
  onComplete,
  onNavigate,
}: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[TOUR_STEPS.length - 1]!;

  const measure = useCallback(() => {
    if (!open) return;
    const target = document.querySelector(step.targetSelector);
    if (target === null) {
      setRect(null);
      return;
    }
    target.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    const box = target.getBoundingClientRect();
    setRect({ top: box.top, left: box.left, width: box.width, height: box.height });
  }, [open, step.targetSelector]);

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Wait one frame so a screen switch triggered with the step change has
    // painted the new target before it is measured.
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, measure]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onComplete();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onComplete]);

  useEffect(() => {
    if (open) tooltipRef.current?.focus();
  }, [open, stepIndex]);

  if (!open) return null;

  const goNext = () => {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      onComplete();
      return;
    }
    const next = TOUR_STEPS[stepIndex + 1]!;
    if (next.screen !== step.screen) {
      onNavigate(next.screen);
    }
    setStepIndex(stepIndex + 1);
  };

  const goBack = () => {
    if (stepIndex === 0) return;
    const previous = TOUR_STEPS[stepIndex - 1]!;
    if (previous.screen !== step.screen) {
      onNavigate(previous.screen);
    }
    setStepIndex(stepIndex - 1);
  };

  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const counterLabel = 'Step ' + (stepIndex + 1) + ' of ' + TOUR_STEPS.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="First-time guided tour"
      className="fixed inset-0 z-50"
    >
      {rect === null ? (
        <div className="absolute inset-0 bg-iron-ink/60 pointer-events-none" />
      ) : (
        <>
          <div
            className="absolute inset-0 bg-iron-ink/60 pointer-events-none"
            style={{
              clipPath:
                'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ' +
                (rect.left - 8) + 'px ' + (rect.top - 8) + 'px, ' +
                (rect.left - 8) + 'px ' + (rect.top + rect.height + 8) + 'px, ' +
                (rect.left + rect.width + 8) + 'px ' + (rect.top + rect.height + 8) + 'px, ' +
                (rect.left + rect.width + 8) + 'px ' + (rect.top - 8) + 'px, ' +
                (rect.left - 8) + 'px ' + (rect.top - 8) + 'px)',
            }}
          />
          <div
            aria-hidden="true"
            className="absolute rounded-lg border-2 border-oxblood pointer-events-none"
            style={{
              top: rect.top - 8,
              left: rect.left - 8,
              width: rect.width + 16,
              height: rect.height + 16,
            }}
          />
        </>
      )}

      <div
        ref={tooltipRef}
        tabIndex={-1}
        className="absolute w-[360px] max-w-[calc(100vw-24px)] p-gutter-md bg-light-surface-container-highest border border-light-outline rounded-lg shadow-2xl flex flex-col gap-gutter-sm focus:outline-none"
        style={
          rect === null
            ? { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
            : { ...tooltipPositionFor(rect), maxWidth: MAX_TOOLTIP_WIDTH }
        }
      >
        <div className="flex items-center justify-between gap-gutter-md">
          <span className="font-mono text-label-sm uppercase text-light-on-surface-variant">
            {counterLabel}
          </span>
          <button
            type="button"
            onClick={onComplete}
            aria-label="Skip tour"
            className="inline-flex items-center gap-gutter-xs text-light-on-surface-variant hover:text-light-on-surface transition-colors duration-state-change"
          >
            <span className="font-mono text-label-sm uppercase">Skip</span>
            <Icon name="x" className="text-body-md" />
          </button>
        </div>
        <h2 className="font-headline text-title-md text-light-on-surface uppercase">
          {step.stepTitle}
        </h2>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          {step.body}
        </p>
        <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
          <button
            type="button"
            onClick={goBack}
            disabled={stepIndex === 0}
            className="px-gutter-md py-gutter-xs rounded-sm border border-light-outline bg-light-surface-container-lowest font-label text-label-sm uppercase text-light-on-surface hover:border-oxblood transition-colors duration-state-change disabled:opacity-50 disabled:pointer-events-none"
          >
            Back
          </button>
          <PrimaryButton onClick={goNext}>
            {isLast ? 'Finish' : 'Next'}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
