import * as Contract from './contract.js';
import * as FD from './frontdata.js';
import {
  Collections,
  logger,
  Service,
  ServiceError
} from '@bayle/common';
import axios from 'axios';
import moment from 'moment';

async function _findOccupants(realm, tenantId, startTerm, endTerm) {
  const filter = {
    $query: {
      $and: [{ realmId: realm._id }]
    }
  };
  if (tenantId) {
    filter['$query']['$and'].push({ _id: tenantId });
  }
  if (startTerm && endTerm) {
    filter['$query']['$and'].push({ 'rents.term': { $gte: startTerm } });
    filter['$query']['$and'].push({ 'rents.term': { $lte: endTerm } });
  } else if (startTerm) {
    filter['$query']['$and'].push({ 'rents.term': startTerm });
  }

  const dbTenants = await Collections.Tenant.find(filter.$query)
    .sort({
      name: 1
    })
    .lean();

  return dbTenants.map((tenant) => {
    tenant._id = String(tenant._id);
    if (startTerm && endTerm) {
      tenant.rents = tenant.rents.filter(
        (rent) => rent.term >= startTerm && rent.term <= endTerm
      );
    } else if (startTerm) {
      tenant.rents = tenant.rents.filter((rent) => rent.term === startTerm);
    }
    return tenant;
  });
}

// Tacit renewal: for tenants whose lease is flagged renewable, roll their end
// date forward (and regenerate the rents) so the schedule covers `untilMoment`.
// Persists only when new terms were actually generated. This is what makes the
// renewal happen automatically when the rents are browsed or paid, since there
// is no background scheduler.
async function _renewLapsedContracts(realm, untilMoment, tenantId) {
  // Only a lapsed, non-terminated contract can renew: filter in the query so
  // browsing rents does not load every tenant of the realm. Whether the lease
  // is renewable lives on the populated lease, so that check stays in the
  // loop (the other guards too, as a safety net against odd documents).
  const query = {
    realmId: realm._id,
    terminationDate: null,
    beginDate: { $ne: null },
    endDate: { $lt: untilMoment.toDate() }
  };
  if (tenantId) {
    query._id = tenantId;
  }

  const dbTenants = await Collections.Tenant.find(query)
    .populate('leaseId')
    .lean();

  for (const tenant of dbTenants) {
    if (
      !tenant.leaseId?.renewable ||
      tenant.terminationDate ||
      !tenant.beginDate ||
      !tenant.endDate ||
      moment(tenant.endDate).isSameOrAfter(untilMoment)
    ) {
      continue;
    }

    try {
      const frequency = tenant.frequency || 'months';
      const contract = {
        ...Contract.fromTenant(tenant),
        // Renew by the lease duration, not by the stored begin->end span,
        // which already includes past renewals. Only trustworthy when the
        // rents run on the lease's own time range.
        renewalTerms:
          tenant.leaseId.timeRange === frequency
            ? tenant.leaseId.numberOfTerms
            : undefined
      };

      const renewed = Contract.renewUntil(contract, untilMoment);
      if (renewed.rents.length > tenant.rents.length) {
        // The occupancy end of each rented property moves with the contract
        // end, and so do the expense date windows. Persist those fields one by
        // one: re-casting the whole properties array would re-cast the
        // embedded property snapshot with it, which throws a CastError on lean
        // documents.
        const fieldsToUpdate = {
          endDate: renewed.end,
          rents: renewed.rents
        };
        renewed.properties?.forEach(({ exitDate, expenses }, index) => {
          if (exitDate) {
            fieldsToUpdate[`properties.${index}.exitDate`] = exitDate;
          }
          if (expenses?.length) {
            fieldsToUpdate[`properties.${index}.expenses`] = expenses;
          }
        });

        await Collections.Tenant.updateOne(
          { _id: tenant._id, realmId: realm._id },
          {
            $set: fieldsToUpdate,
            // Audit trail: when the renewal ran and how far it rolled the end
            // date (one run can cover several lease durations after a lapse).
            $push: {
              renewals: {
                renewedOn: new Date(),
                previousEndDate: tenant.endDate,
                newEndDate: renewed.end
              }
            }
          }
        );
      }
    } catch (error) {
      logger.error(error);
    }
  }
}

async function _getEmailStatus(
  authorizationHeader,
  locale,
  realm,
  startTerm,
  endTerm
) {
  const { DEMO_MODE, EMAILER_URL } =
    Service.getInstance().envConfig.getValues();
  try {
    let emailEndPoint = `${EMAILER_URL}/status/${startTerm}`;
    if (endTerm) {
      emailEndPoint = `${EMAILER_URL}/status/${startTerm}/${endTerm}`;
    }
    const response = await axios.get(emailEndPoint, {
      headers: {
        authorization: authorizationHeader,
        organizationid: String(realm._id),
        'Accept-Language': locale
      }
    });
    logger.debug(response.data);
    return response.data.reduce((acc, status) => {
      // a failed send is logged too: it must not show as a document sent
      // (records without status predate the send log rework and were sent)
      if (status.status === 'failed') {
        return acc;
      }
      const data = {
        sentTo: status.sentTo,
        sentDate: status.sentDate
      };
      if (!acc[status.recordId]) {
        acc[status.recordId] = { [status.templateName]: [] };
      }
      let documents = acc[status.recordId][status.templateName];
      if (!documents) {
        documents = [];
        acc[status.recordId][status.templateName] = documents;
      }
      documents.push(data);
      return acc;
    }, {});
  } catch (error) {
    logger.error(error);
    if (DEMO_MODE) {
      logger.info('email status fallback workflow activated in demo mode');
      return {};
    } else {
      throw error.data;
    }
  }
}

async function _getRentsDataByTerm(
  authorizationHeader,
  locale,
  realm,
  currentDate,
  frequency
) {
  const startTerm = Number(currentDate.startOf(frequency).format('YYYYMMDDHH'));
  const endTerm = Number(currentDate.endOf(frequency).format('YYYYMMDDHH'));

  const [dbOccupants, emailStatus = {}] = await Promise.all([
    _findOccupants(realm, null, startTerm, endTerm),
    _getEmailStatus(
      authorizationHeader,
      locale,
      realm,
      startTerm,
      endTerm
    ).catch(logger.error)
  ]);

  // compute rents
  const rents = dbOccupants.reduce((acc, occupant) => {
    acc.push(
      ...occupant.rents
        .filter((rent) => rent.term >= startTerm && rent.term <= endTerm)
        .map((rent) =>
          FD.toRentData(rent, occupant, emailStatus?.[occupant._id])
        )
    );
    return acc;
  }, []);

  // compute rents overview
  const overview = {
    countAll: 0,
    countPaid: 0,
    countPartiallyPaid: 0,
    countNotPaid: 0,
    totalToPay: 0,
    totalPaid: 0,
    totalNotPaid: 0
  };
  rents.reduce((acc, rent) => {
    if (rent.totalAmount <= 0 || rent.newBalance >= 0) {
      acc.countPaid++;
    } else if (rent.payment > 0) {
      acc.countPartiallyPaid++;
    } else {
      acc.countNotPaid++;
    }
    acc.countAll++;
    acc.totalToPay += rent.totalToPay;
    acc.totalPaid += rent.payment;
    acc.totalNotPaid -= rent.newBalance < 0 ? rent.newBalance : 0;
    return acc;
  }, overview);

  return { overview, rents };
}

////////////////////////////////////////////////////////////////////////////////
// Exported functions
////////////////////////////////////////////////////////////////////////////////
export async function update(req, res) {
  const realm = req.realm;
  const authorizationHeader = req.headers.authorization;
  const locale = req.headers['accept-language'];
  const paymentData = req.body;
  const term = `${paymentData.year}${paymentData.month}0100`;

  res.json(
    await _updateByTerm(authorizationHeader, locale, realm, term, paymentData)
  );
}

export async function updateByTerm(req, res) {
  const realm = req.realm;
  const term = req.params.term;
  const authorizationHeader = req.headers.authorization;
  const locale = req.headers['accept-language'];
  const paymentData = req.body;

  res.json(
    await _updateByTerm(authorizationHeader, locale, realm, term, paymentData)
  );
}

async function _updateByTerm(
  authorizationHeader,
  locale,
  realm,
  term,
  paymentData
) {
  if (!paymentData.promo && paymentData.promo <= 0) {
    paymentData.promo = 0;
    paymentData.notepromo = null;
  }

  if (!paymentData.extracharge && paymentData.extracharge <= 0) {
    paymentData.extracharge = 0;
    paymentData.noteextracharge = null;
  }

  await _renewLapsedContracts(
    realm,
    moment(String(term), 'YYYYMMDDHH'),
    paymentData._id
  );

  const occupant = await Collections.Tenant.findOne({
    _id: paymentData._id,
    realmId: realm._id
  }).lean();

  const contract = Contract.fromTenant(occupant);

  const settlements = {
    payments: [],
    debts: [],
    discounts: [],
    description: ''
  };

  if (paymentData) {
    if (paymentData.payments && paymentData.payments.length) {
      settlements.payments = paymentData.payments
        .filter(({ amount }) => amount && Number(amount) > 0)
        .map((payment) => ({
          date: payment.date || '',
          amount: Number(payment.amount),
          type: payment.type || '',
          reference: payment.reference || '',
          description: payment.description || ''
        }));
    }

    if (paymentData.promo) {
      settlements.discounts.push({
        origin: 'settlement',
        description: paymentData.notepromo || '',
        amount:
          paymentData.promo *
          (contract.vatRate ? 1 / (1 + contract.vatRate) : 1)
      });
    }

    if (paymentData.extracharge) {
      settlements.debts.push({
        description: paymentData.noteextracharge || '',
        amount:
          paymentData.extracharge *
          (contract.vatRate ? 1 / (1 + contract.vatRate) : 1)
      });
    }

    if (paymentData.description) {
      settlements.description = paymentData.description;
    }
  }

  occupant.rents = Contract.payTerm(contract, term, settlements).rents;

  const emailStatus =
    (await _getEmailStatus(
      authorizationHeader,
      locale,
      realm,
      Number(term)
    ).catch(logger.error)) || {};

  // Only occupant.rents changes here. Persisting the whole lean document
  // forces Mongoose to re-cast every field, including the embedded
  // properties[].property snapshot, which can throw a CastError. Persist
  // just the rents field.
  await Collections.Tenant.updateOne(
    {
      _id: occupant._id,
      realmId: realm._id
    },
    { $set: { rents: occupant.rents } }
  );

  const savedOccupant = await Collections.Tenant.findOne({
    _id: occupant._id,
    realmId: realm._id
  }).lean();

  const rent = savedOccupant.rents.filter(
    (rent) => rent.term === Number(term)
  )[0];

  return FD.toRentData(
    rent,
    savedOccupant,
    emailStatus?.[String(savedOccupant._id)]
  );
}

export async function rentsOfOccupant(req, res) {
  const realm = req.realm;
  const { id } = req.params;
  const term = Number(moment().format('YYYYMMDDHH'));

  await _renewLapsedContracts(realm, moment(), id);

  const dbOccupants = await _findOccupants(realm, id);
  if (!dbOccupants.length) {
    return res.sendStatus(404);
  }

  const dbOccupant = dbOccupants[0];
  const rentsToReturn = dbOccupant.rents.map((currentRent) => {
    const rent = FD.toRentData(currentRent);
    if (currentRent.term === term) {
      rent.active = 'active';
    }
    rent.vatRatio = dbOccupant.vatRatio;
    return rent;
  });

  res.json({
    occupant: FD.toOccupantData(dbOccupant),
    rents: rentsToReturn
  });
}

export async function rentOfOccupantByTerm(req, res) {
  const realm = req.realm;
  const { id, term } = req.params;

  res.json(
    await _rentOfOccupant(
      req.headers.authorization,
      req.headers['accept-language'],
      realm,
      id,
      term
    )
  );
}

async function _rentOfOccupant(
  authorizationHeader,
  locale,
  realm,
  tenantId,
  term
) {
  await _renewLapsedContracts(
    realm,
    moment(String(term), 'YYYYMMDDHH'),
    tenantId
  );

  const [dbOccupants = [], emailStatus = {}] = await Promise.all([
    _findOccupants(realm, tenantId, Number(term)).catch(logger.error),
    _getEmailStatus(authorizationHeader, locale, realm, Number(term)).catch(
      logger.error
    )
  ]);

  if (!dbOccupants.length) {
    throw new ServiceError('tenant not found', 404);
  }
  const dbOccupant = dbOccupants[0];

  if (!dbOccupant.rents.length) {
    throw new ServiceError('rent not found', 404);
  }
  const rent = FD.toRentData(
    dbOccupant.rents[0],
    dbOccupant,
    emailStatus?.[dbOccupant._id]
  );
  if (rent.term === Number(moment().format('YYYYMMDDHH'))) {
    rent.active = 'active';
  }
  rent.vatRatio = dbOccupant.vatRatio;

  return rent;
}

export async function all(req, res) {
  const realm = req.realm;

  let currentDate = moment().startOf('month');
  if (req.params.year && req.params.month) {
    currentDate = moment(`${req.params.month}/${req.params.year}`, 'MM/YYYY');
  }

  await _renewLapsedContracts(realm, moment(currentDate).endOf('month'));

  res.json(
    await _getRentsDataByTerm(
      req.headers.authorization,
      req.headers['accept-language'],
      realm,
      currentDate,
      'months'
    )
  );
}
