export const usersRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  findConflicts: jest.fn(),
  update: jest.fn(),
  updateRoles: jest.fn(),
  updateStatus: jest.fn(),
  deactivate: jest.fn(),
  delete: jest.fn(),
  findByRoles: jest.fn(),
  findPreferencesByIds: jest.fn(),
};

export const inventoryRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  findBySerialNumber: jest.fn(),
  getStats: jest.fn(),
  findLowStock: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  restock: jest.fn(),
  hasPartUsages: jest.fn(),
  delete: jest.fn(),
};

export const metersRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  findByAssetAndName: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  recordReading: jest.fn(),
  findReadings: jest.fn(),
};

export const assetsRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  findBySerialNumber: jest.fn(),
  getStats: jest.fn(),
  findWarrantyExpiring: jest.fn(),
  markWarrantyReminded: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  hasActiveTasks: jest.fn(),
  delete: jest.fn(),
};

export const reordersRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  getStats: jest.fn(),
  raise: jest.fn(),
  markOrdered: jest.fn(),
  cancel: jest.fn(),
  receive: jest.fn(),
  findItemsNeedingReorder: jest.fn(),
};

export const tasksRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  findOverdue: jest.fn(),
  findDueSoon: jest.fn(),
  markReminded: jest.fn(),
  findActiveForUser: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  cancel: jest.fn(),
  delete: jest.fn(),
};

export const notificationsRepositoryMock = {
  findAll: jest.fn(),
  findById: jest.fn(),
  countUnread: jest.fn(),
  create: jest.fn(),
  createMany: jest.fn(),
  findActiveDuplicateKeys: jest.fn(),
  update: jest.fn(),
  markAllAsRead: jest.fn(),
  markRelatedAsRead: jest.fn(),
  delete: jest.fn(),
};

export const authRepositoryMock = {
  findByEmail: jest.fn(),
  findById: jest.fn(),
  findByUserName: jest.fn(),
  create: jest.fn(),
};

export const invitesRepositoryMock = {
  create: jest.fn(),
  findById: jest.fn(),
  findByToken: jest.fn(),
  findUnusedByEmail: jest.fn(),
  markUsed: jest.fn(),
  delete: jest.fn(),
  findPending: jest.fn(),
};
