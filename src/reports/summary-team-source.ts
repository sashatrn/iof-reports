import { type Logger } from "pino";
import { type AppConfig } from "../config";
import { type Participant } from "../io/parse-iof";
import { type SummaryTeamSourceGroup } from "../scoring/summary-team";
import { type GenderTeamResult } from "../scoring/side-by-side-team";
import { buildGenderIndividualTeamResults } from "./individual-gender-team-results";
import { buildGroupedIndividualTeamResults } from "./individual-team-results";
import {
  buildFlatRelayTeamResults,
  buildGroupedRelayTeamResults,
  buildSideBySideRelayTeamResults,
  type RelayClass,
} from "./relay-report";
import {
  buildSideBySideRogainingTeamResults,
  type SideBySideRogainingClass,
} from "./side-by-side-rogaining-report";
import { buildSideBySideIndividualTeamResults } from "../scoring/side-by-side-team";

export type SummaryTeamSourceType =
  | "individual"
  | "relay"
  | "side-by-side-rogaining";

export type SummaryTeamMember = {
  name: string;
  organisation: string;
  groupName?: string;
};

// Keep the full roster separate from counted results: even a zero-point result
// can belong to a member of a team that wins the overall competition.
export function buildSummaryTeamMembers(
  entries: Array<{ name: string; organisation: string; className: string }>,
  type: SummaryTeamSourceType,
  config: AppConfig,
): SummaryTeamMember[] {
  const isRelay = type === "relay";
  const settings = isRelay ? config.relay : config.individual;
  const sideBySide = type === "side-by-side-rogaining" ||
    (isRelay
      ? config.relay.scoring === "side-by-side" && settings.teamResults === "grouped"
      : settings.teamResults === "side-by-side");

  if (!sideBySide && settings.teamResults === "none") return [];

  const groups = (sideBySide ? config["side-by-side"].ageGroups : settings.classOrderGroups)
    .map((group) => ({ name: group.name, regex: new RegExp(group.classRegex) }));
  const grouped = !sideBySide && settings.teamResults === "grouped";
  const teamFilter = new RegExp(settings.teamFilterRegex);
  const classFilter = new RegExp(settings.classFilterRegex);

  return entries.flatMap((entry) => {
    const member = { name: entry.name.trim(), organisation: entry.organisation.trim() || "Unknown" };
    const className = entry.className.replace(/\s*\(запасні\)\s*$/iu, "");
    if (!member.name || member.name === "Unknown") return [];
    if (sideBySide) {
      return groups.filter((group) => group.regex.test(className))
        .map((group) => ({ ...member, groupName: group.name }));
    }
    if (grouped) {
      if (!teamFilter.test(member.organisation) || !classFilter.test(className)) return [];
      return [{ ...member, groupName: groups.find((group) => group.regex.test(className))?.name ?? "Загальний залік" }];
    }
    if (!isRelay && settings.teamResults === "gender" &&
      ![...config.genderMapping.menPrefixes, ...config.genderMapping.womenPrefixes]
        .some((prefix) => entry.className.startsWith(prefix))) return [];
    return [member];
  });
}

function mergeGenderResults(
  results: GenderTeamResult[],
): Array<{ organisation: string; points: number }> {
  return results.map((result) => ({
    organisation: result.club,
    points: result.points,
  }));
}

export function buildIndividualSummaryTeamGroups(
  participants: Participant[],
  config: AppConfig,
  logger?: Logger,
): SummaryTeamSourceGroup[] {
  if (config.individual.teamResults === "side-by-side") {
    return buildSideBySideIndividualTeamResults(participants, config).map((group) => ({
      name: group.name,
      results: group.teams.map((team) => ({
        organisation: team.organisation,
        points: team.points,
        countedPlaces: team.countedResults.map((result) => result.place),
      })),
    }));
  }

  if (config.individual.teamResults === "grouped") {
    return buildGroupedIndividualTeamResults(
      participants,
      config.individual.teamFilterRegex,
      config.individual.classFilterRegex,
      config.individual.classOrderGroups,
      config.individual.teamResultLimits,
    ).map((group) => ({
      name: group.name,
      results: group.teams,
    }));
  }

  if (config.individual.teamResults === "gender") {
    const teamResults = buildGenderIndividualTeamResults(participants, config, logger);

    return [{
      results: [
        ...mergeGenderResults(teamResults.men),
        ...mergeGenderResults(teamResults.women),
      ],
    }];
  }

  return [];
}

export function buildRelaySummaryTeamGroups(
  classes: RelayClass[],
  config: AppConfig,
): SummaryTeamSourceGroup[] {
  if (config.relay.scoring === "side-by-side" && config.relay.teamResults === "grouped") {
    return buildSideBySideRelayTeamResults(classes, config).map((group) => ({
      name: group.name,
      results: group.teams.map((team) => ({
        organisation: team.organisation,
        points: team.points,
        countedPlaces: team.countedResults.map((result) => result.place),
      })),
    }));
  }

  if (config.relay.teamResults === "grouped") {
    return buildGroupedRelayTeamResults(classes, config).map((group) => ({
      name: group.name,
      results: group.teams,
    }));
  }

  if (config.relay.teamResults === "flat") {
    return [{ results: buildFlatRelayTeamResults(classes) }];
  }

  return [];
}

export function buildRogainingSummaryTeamGroups(
  classes: SideBySideRogainingClass[],
  config: AppConfig,
): SummaryTeamSourceGroup[] {
  return buildSideBySideRogainingTeamResults(classes, config).map((group) => ({
    name: group.name,
    results: group.teams.map((team) => ({
      organisation: team.organisation,
      points: team.points,
      countedPlaces: team.countedResults.map((result) => result.place),
    })),
  }));
}
