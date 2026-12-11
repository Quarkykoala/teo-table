import { createRoot } from 'react-dom/client';
import { LazyMotion, MotionConfig } from 'motion/react';
import App from './App.tsx';
import './index.css';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

const loadMotionFeatures = () => import('./motionFeatures').then((module) => module.default);

function Root() {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'never'}>
      <LazyMotion features={loadMotionFeatures} strict>
        <App />
      </LazyMotion>
    </MotionConfig>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
