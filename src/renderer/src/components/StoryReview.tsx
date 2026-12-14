import { reviewOf, type ReviewWhen, type StoryModel, type StoryReview as Review, type StoryView } from '@shared/story'
import { useCode } from '../codeStore'

// The editorial reviewer: when a section is read over before it is saved, and whether you see it
// before that. Its remarks are for the model that writes the story; the page says how many there were.

const WHEN: [ReviewWhen, string, string][] = [
  ['off', 'Off', 'The writer reads its sections over itself.'],
  ['needed', 'When needed', 'When characters acted for themselves, while an arc with its own rules is on, and when the writer is unsure. Your everyday active arc doesn\'t count.'],
  ['every', 'Every section', 'Each one is reviewed before it is saved.']
]
export const whenName = (when: ReviewWhen): string => WHEN.find(([w]) => w === when)![1]
const TIMES = [60, 120, 180, 300, 600, 1200, 1800]

export function StoryReview({ story, models, onClose }: { story: StoryView; models: StoryModel[]; onClose: () => void }) {
  const review = reviewOf(story.settings)
  const set = (patch: Partial<Review>): void => void useCode.getState().setStorySettings({ review: patch })
  return (
    <section
      className="story-accounts story-cast story-review"
      aria-label="Editorial reviewer"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>Editorial reviewer</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="field-note">Reads a section with fresh eyes before it is saved: what doesn't fit your documents, what you asked for and isn't there, who stands where, who knows what. It changes nothing. The writer decides what to correct.</p>
      <div className="story-modes" role="radiogroup" aria-label="When a section is reviewed">
        {WHEN.map(([when, name, about]) => (
          <label key={when}>
            <input type="radio" name="story-review" checked={review.when === when} onChange={() => set({ when })} />
            <span>
              <b>{name}</b> <span className="field-note">{about}</span>
            </span>
          </label>
        ))}
      </div>
      {review.when !== 'off' && (
        <>
          <div className="story-modes">
            <label>
              <input type="checkbox" checked={review.hold} onChange={(e) => set({ hold: e.target.checked })} />
              <span>
                <b>Show the text only when it is finished</b> <span className="field-note">You don't read along and wait longer, but nothing you have read changes afterwards. You can still look before. With "Ask before saving" you are asked once, at the end.</span>
              </span>
            </label>
          </div>
          <div className="story-cast-set">
            <label>
              Go on without it after
              <select className="code-model" value={review.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
                {[...new Set([...TIMES, review.seconds])].sort((a, b) => a - b).map((s) => (
                  <option key={s} value={s}>
                    {s % 60 ? `${s} seconds` : `${s / 60} min`}
                  </option>
                ))}
              </select>
            </label>
            {story.runner === 'claude' && (
              <label>
                Its model
                <select className="code-model" value={review.model} onChange={(e) => set({ model: e.target.value })}>
                  <option value="">The story's own</option>
                  {review.model && !models.some((m) => m.value === review.model) && <option value={review.model}>{review.model}</option>}
                  {models.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p className="field-note">A review is one more request, with your guide and the documents that matter, and then the writer's corrections. A section is reviewed once. If that fails, it is saved as it was written and you are told.</p>
        </>
      )}
    </section>
  )
}
