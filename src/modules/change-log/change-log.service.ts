import { BadRequestError } from "../../errors";
import { CHANGE_LOG_RANGE_MESSAGE } from "./change-log.constants";
import { changeLogRepository } from "./change-log.repository";
import type { ChangeLogQuery } from "./change-log.schemas";

export const changeLogService = {
  findAll: async (query: ChangeLogQuery) => {
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestError(CHANGE_LOG_RANGE_MESSAGE);
    }

    return changeLogRepository.findAll(query);
  },
  findFilterOptions: () => changeLogRepository.findFilterOptions(),
};
