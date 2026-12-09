INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (
        gen_random_uuid(),
        'records.read.all',
        'Read operational records across departments for executive oversight.',
        CURRENT_TIMESTAMP
    ),
    (
        gen_random_uuid(),
        'logistics.documents.read.all',
        'Read vehicle documents across departments for operational oversight.',
        CURRENT_TIMESTAMP
    ),
    (
        gen_random_uuid(),
        'finance.records.read.all',
        'Read finance records across departments for finance oversight.',
        CURRENT_TIMESTAMP
    )
ON CONFLICT ("code") DO UPDATE
SET "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission
  ON (role."code" IN ('BOARD_EXECUTIVE', 'COO') AND permission."code" = 'records.read.all')
  OR (role."code" = 'COO' AND permission."code" = 'logistics.documents.read.all')
  OR (role."code" IN ('BOARD_EXECUTIVE', 'CFO') AND permission."code" = 'finance.records.read.all')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
