import { useEffect, useState } from 'react';
import Landing, { type LandingChoice } from './Landing';
import SatelliteCommsApp from './apps/SatelliteCommsApp';
import SupernovaApp from './supernova/SupernovaApp';
import ComingSoon from './apps/ComingSoon';
import FlightDebriefApp from './flightdebrief/FlightDebriefApp';

// Hash-based routing (no router dependency needed for 4 screens) — keeps the choice
// refresh-safe and back/forward-button friendly without adding react-router.
const HASH_TO_CHOICE: Record<string, LandingChoice> = {
  '#supernova': 'supernova',
  '#satcom': 'satcom',
  '#groundcom': 'groundcom',
  '#flightdebrief': 'flightdebrief',
};
const CHOICE_TO_HASH: Record<LandingChoice, string> = {
  supernova: '#supernova',
  satcom: '#satcom',
  groundcom: '#groundcom',
  flightdebrief: '#flightdebrief',
};

function readChoiceFromHash(): LandingChoice | null {
  return HASH_TO_CHOICE[window.location.hash] ?? null;
}

export default function App() {
  const [choice, setChoice] = useState<LandingChoice | null>(() => readChoiceFromHash());

  useEffect(() => {
    const onHashChange = () => setChoice(readChoiceFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const choose = (next: LandingChoice) => {
    window.location.hash = CHOICE_TO_HASH[next];
    setChoice(next);
  };
  const backToLanding = () => {
    window.location.hash = '';
    setChoice(null);
  };

  if (choice === 'satcom') return <SatelliteCommsApp onBack={backToLanding} />;
  if (choice === 'supernova') return <SupernovaApp onBack={backToLanding} />;
  if (choice === 'groundcom') return <ComingSoon title="תקשורת קרקעית" onBack={backToLanding} />;
  if (choice === 'flightdebrief') return <FlightDebriefApp onBack={backToLanding} />;
  return <Landing onChoose={choose} />;
}
