type StepBody = () => Promise<void>;
type StepRunner = (title: string, body: StepBody) => Promise<void>;

// Creates BDD-style step helpers mapped to Playwright test.step.
export function createBddSteps(step: StepRunner): {
  Given: (title: string, body: StepBody) => Promise<void>;
  When: (title: string, body: StepBody) => Promise<void>;
  Then: (title: string, body: StepBody) => Promise<void>;
  And: (title: string, body: StepBody) => Promise<void>;
} {
  return {
    Given: (title, body) => step(`Given ${title}`, body),
    When: (title, body) => step(`When ${title}`, body),
    Then: (title, body) => step(`Then ${title}`, body),
    And: (title, body) => step(`And ${title}`, body),
  };
}
