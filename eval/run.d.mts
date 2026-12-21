export interface Fixture {
  id: string;
  title: string;
  mode: "safe" | "experimental";
  prompt: string;
  workspace: Record<string, string>;
  assertions: Array<{ type: string, limit?: number }>;
}

export function loadFixtures(): Fixture[];
export function parseReport(text: string): Record<string, unknown>;
export function validateReport(report: unknown, fixture: Fixture): string[];
export function evaluateFixture(fixture: Fixture, report: unknown): {
  fixtureId: string;
  passed: boolean;
  errors: string[];
};
