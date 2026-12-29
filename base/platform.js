const persistentState = require('./helpers/persistentState')
const { guard } = require('../helpers/guard')



class HomebridgePlatform {

  constructor (log, config = {}, homebridge) {
    this.log = log;
    this.config = config;
    this.homebridge = homebridge;

    // State is always kept inside Homebridge's storage folder; a different folder is only
    // accepted from the unit tests (the old "homebridgeDirectory" option is ignored).
    const homebridgeDirectory = config.isUnitTest ? config.homebridgeDirectory : undefined;
    if (config.homebridgeDirectory && !config.isUnitTest && log) {
      log('\x1b[33m[WARNING]\x1b[0m "homebridgeDirectory" is no longer supported and is ignored: state is kept in the Homebridge storage folder.');
    }

    persistentState.init({ homebridge, homebridgeDirectory });

    //Set LogLevel
    switch(this.config.logLevel){
      case 'none':
        this.logLevel = 6;
        break;
      case 'critical':
        this.logLevel = 5;
        break;
      case 'error':
        this.logLevel = 4;
        break;
      case 'warning':
        this.logLevel = 3;
        break;
      case 'info':
        this.logLevel = 2;
        break;
      case 'debug':
        this.logLevel = 1;
        break;
      case 'trace':
        this.logLevel = 0;
        break;
      default:
        //default to 'info':
        if(this.config.logLevel !== undefined) {log(`\x1b[31m[CONFIG ERROR] \x1b[33mlogLevel\x1b[0m should be one of: trace, debug, info, warning, error, critical, or none.`);}
        this.logLevel = 2;
        break;
    }
    if(this.config.debug) {this.logLevel = Math.min(1, this.logLevel);}
    if(this.config.disableLogs) {this.logLevel = 6;}  
  }

  async addAccessories (accessories) {
    throw new Error('The addAccessories method must be overridden.')
  }

  /** Build the accessory instances from the config (failed ones are listed in failedAccessories). */
  async buildAccessories () {
    const accessories = [];
    await this.addAccessories(accessories);
    this.prepareAccessories(accessories);
    return accessories;
  }

  /** Once the accessories are built: log settings, and let them know about each other. */
  prepareAccessories (accessories) {
    const { disableLogs } = this.config;

    // Disable logs if requested
    if (disableLogs !== undefined) {
      accessories.forEach((accessory) => {
        if (accessory.config.disableLogs === undefined) {
          accessory.disableLogs = disableLogs
        }
      })
    }

    // Let accessories know about one-another if they wish
    accessories.forEach((accessory) => {
      if (accessory.updateAccessories) {
        guard(this.log, `${accessory.name} (looking up other accessories)`, () => accessory.updateAccessories(accessories))();
      }
    })
  }
}

module.exports = HomebridgePlatform;
