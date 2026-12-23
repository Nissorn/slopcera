import { toSqlScript } from '~/store';
import { seedStatements } from '../seed';

process.stdout.write(toSqlScript(seedStatements()));
