import { useId } from 'react';
import { WRAPPED_CHAPTER_OPENINGS, type WrappedQuizQuestion } from './wrappedQuiz';
import type { WrappedStoryId } from './yearWrapped';
import './wrappedQuiz.css';

export function WrappedQuiz({ id, quiz, choice, checking, onChoose }: {
  id: Exclude<WrappedStoryId, 'cover'>;
  quiz: WrappedQuizQuestion | null;
  choice: string | undefined;
  checking: boolean;
  onChoose: (choice: string) => void;
}) {
  const titleId = useId();
  const opening = WRAPPED_CHAPTER_OPENINGS[id];
  const feedback = checking ? 'Un attimo…'
    : choice === undefined ? ''
    : choice === quiz?.correct ? 'Bravo, ti conosci bene.' : 'La memoria fa i suoi sconti.';

  return (
    <article className="wrapped-quiz" aria-labelledby={titleId}>
      <p className="wrapped-quiz-narration">{opening.narration}</p>
      <h2 id={titleId}>{quiz?.question ?? opening.question}</h2>
      {quiz && (
        <div className="wrapped-quiz-choices">
          {quiz.choices.map((option, index) => (
            <button type="button" className="wrapped-quiz-choice" key={option}
              aria-pressed={option === choice} aria-disabled={choice !== undefined || undefined}
              onClick={() => onChoose(option)}>
              <span className="wrapped-quiz-letter" aria-hidden="true">{'ABC'[index]}</span>
              <span>{option}</span>
            </button>
          ))}
        </div>
      )}
      {quiz?.context && <p className="wrapped-quiz-context">{quiz.context}</p>}
      <div className="wrapped-quiz-footer">
        <p role="status" className="wrapped-quiz-feedback" data-checking={checking || undefined}>{feedback}</p>
        <p className="wrapped-quiz-next">
          {checking ? 'Rullo di tamburi' : 'Scorri per la risposta'} <span aria-hidden="true">{checking ? '…' : '↓'}</span>
        </p>
      </div>
    </article>
  );
}
