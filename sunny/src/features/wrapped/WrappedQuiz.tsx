import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { WrappedQuizQuestion } from './wrappedQuiz';
import './wrappedQuiz.css';

export function WrappedQuiz({ quiz, children }: { quiz: WrappedQuizQuestion; children: ReactNode }) {
  const titleId = useId();
  const [response, setResponse] = useState<{ choice?: string }>();
  const resultRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (response) resultRef.current?.focus({ preventScroll: true });
  }, [response]);

  if (response) {
    const correct = response.choice === quiz.correct;
    return (
      <div className="wrapped-quiz-reveal">
        <div ref={resultRef} tabIndex={-1} data-wrapped-quiz-result className="wrapped-quiz-result">
          <span>{correct ? 'Esatto!' : 'La risposta era'}</span>
          <strong>{quiz.correct}</strong>
        </div>
        {children}
      </div>
    );
  }

  return (
    <article className="wrapped-quiz" aria-labelledby={titleId}>
      <p className="wrapped-quiz-kicker">Indovina il tuo anno</p>
      <h2 id={titleId}>{quiz.question}</h2>
      <div className="wrapped-quiz-choices">
        {quiz.choices.map((choice, index) => (
          <button type="button" className="wrapped-quiz-choice" key={choice} onClick={() => setResponse({ choice })}>
            <span className="wrapped-quiz-letter" aria-hidden="true">{'ABC'[index]}</span>
            <span>{choice}</span>
          </button>
        ))}
      </div>
      {quiz.context && <p className="wrapped-quiz-context">{quiz.context}</p>}
      <button type="button" className="wrapped-quiz-skip" onClick={() => setResponse({})}>Mostra risposta</button>
    </article>
  );
}
