const ServiceManagerTypes = require('../helpers/serviceManagerTypes');
const PoweredAccessory = require('./powered');

class TVAccessory extends PoweredAccessory {
  powerCharacteristic() {
    return Characteristic.Active;
  }

  setDefaults() {
    super.setDefaults();
    this.config.subType = this.config.subType || 'tv';
  }

  async setSwitchState(hexData) {
    const isLatest = this.startAction('power');

    this.reset(); // a newer tap replaces what is still being sent
    if (hexData) {await this.performSend(hexData);}

    if (isLatest()) {this.checkAutoOnOff();}
  }

  getServices() {
    const services = this.getInformationServices();

    services.push(this.serviceManager.service);
    services.push(...this.serviceManagers);

    return services;
  }

  setupServiceManager() {
    const { data, name, config, serviceManagerType, log } = this;
    const { on, off } = data || {};

    // Like the power button: "No Response" while the BroadLink can't be used
    const whenAvailable = (handler) => this.serviceManager.guardAvailability(this, handler);

    this.serviceManagers = [];
    this.serviceManager = new ServiceManagerTypes[serviceManagerType](
      name,
      Service.Television,
      log
    );

    this.serviceManager.setCharacteristic(Characteristic.ConfiguredName, name);

    this.serviceManager.setCharacteristic(
      Characteristic.SleepDiscoveryMode,
      Characteristic.SleepDiscoveryMode.ALWAYS_DISCOVERABLE
    );

    this.serviceManager.addToggleCharacteristic({
      name: 'switchState',
      type: Characteristic.Active,
      getMethod: this.getCharacteristicValue,
      setMethod: this.setCharacteristicValue,
      bind: this,
      props: {
        onData: on || data,
        offData: off || undefined,
        setValuePromise: this.setSwitchState.bind(this)
      }
    });

    this.serviceManager.setCharacteristic(Characteristic.ActiveIdentifier, 1);

    this.serviceManager
      .getCharacteristic(Characteristic.ActiveIdentifier)
      .on('get', whenAvailable((callback) => callback(null, this.state.input || 0)))
      .on('set', whenAvailable((newValue, callback) => {
        if (
          !data ||
          !data.inputs ||
          !data.inputs[newValue] ||
          !data.inputs[newValue].data
        ) {
          log(`${name} Input: No input data found. Ignoring request.`);
          callback(null);
          return;
        }

        const previousInput = this.state.input;
        this.state.input = newValue;

        // Not confirmed: the TV is still on the previous input
        this.performSend(data.inputs[newValue].data).then((confirmed) => {
          if (confirmed || this.state.input !== newValue) {return;}
          this.state.input = previousInput;
          this.serviceManager.updateCharacteristic(Characteristic.ActiveIdentifier, previousInput || 0);
        });

        callback(null);
      }));

    this.serviceManager
      .getCharacteristic(Characteristic.RemoteKey)
      .on('set', whenAvailable((newValue, callback) => {
        if (!data || !data.remote) {
          log(`${name} RemoteKey: No remote keys found. Ignoring request.`);
          callback(null);
          return;
        }

        let hexData = null;
        switch (newValue) {
          case Characteristic.RemoteKey.REWIND:
            hexData = data.remote.rewind; // not found yet
            break;
          case Characteristic.RemoteKey.FAST_FORWARD:
            hexData = data.remote.fastForward; // not found yet
            break;
          case Characteristic.RemoteKey.NEXT_TRACK:
            hexData = data.remote.nextTrack; // not found yet
            break;
          case Characteristic.RemoteKey.PREVIOUS_TRACK:
            hexData = data.remote.previousTrack; // not found yet
            break;
          case Characteristic.RemoteKey.ARROW_UP:
            hexData = data.remote.arrowUp;
            break;
          case Characteristic.RemoteKey.ARROW_DOWN:
            hexData = data.remote.arrowDown;
            break;
          case Characteristic.RemoteKey.ARROW_LEFT:
            hexData = data.remote.arrowLeft;
            break;
          case Characteristic.RemoteKey.ARROW_RIGHT:
            hexData = data.remote.arrowRight;
            break;
          case Characteristic.RemoteKey.SELECT:
            hexData = data.remote.select;
            break;
          case Characteristic.RemoteKey.BACK:
            hexData = data.remote.back;
            break;
          case Characteristic.RemoteKey.EXIT:
            hexData = data.remote.exit;
            break;
          case Characteristic.RemoteKey.PLAY_PAUSE:
            hexData = data.remote.playPause;
            break;
          case Characteristic.RemoteKey.INFORMATION:
            hexData = data.remote.info;
            break;
        }

        if (!hexData) {
          log(`${name} RemoteKey: No IR code found for received remote input!`);
          callback(null);
          return;
        }

        this.performSend(hexData);
        callback(null);
      }));

    this.serviceManager
      .getCharacteristic(Characteristic.PowerModeSelection)
      .on('set', whenAvailable((newValue, callback) => {
        if (!data || !data.powerMode) {
          log(
            `${name} PowerModeSelection: No settings data found. Ignoring request.`
          );
          callback(null);
          return;
        }

        let hexData = null;
        switch (newValue) {
          case Characteristic.PowerModeSelection.SHOW: // TV settings
            hexData = data.powerMode.show;
            break;
          case Characteristic.PowerModeSelection.HIDE: // not found yet
            hexData = data.powerMode.hide;
            break;
        }

        if (!hexData) {
          log(
            `${name} PowerModeSelection: No IR code found for received remote input!`
          );
          callback(null);
          return;
        }

        this.performSend(hexData);
        callback(null);
      }));

    const speakerService = new Service.TelevisionSpeaker('Speaker', 'Speaker');

    speakerService.setCharacteristic(
      Characteristic.Active,
      Characteristic.Active.ACTIVE
    );
    // IR can only step the volume up or down; there is no level to report or set. RELATIVE
    // tells HomeKit exactly that (the Remote's volume buttons), ABSOLUTE would promise a level.
    speakerService.setCharacteristic(
      Characteristic.VolumeControlType,
      Characteristic.VolumeControlType.RELATIVE
    );

    speakerService
      .getCharacteristic(Characteristic.VolumeSelector)
      .on('set', whenAvailable((newValue, callback) => {
        if (!data || !data.volume) {
          log(
            `${name} VolumeSelector: No settings data found. Ignoring request.`
          );
          callback(null);
          return;
        }

        let hexData = null;
        switch (newValue) {
          case Characteristic.VolumeSelector.INCREMENT:
            hexData = data.volume.up;
            break;
          case Characteristic.VolumeSelector.DECREMENT:
            hexData = data.volume.down;
            break;
        }

        if (!hexData) {
          log(
            `${name} VolumeSelector: No IR code found for received remote input!`
          );
          callback(null);
          return;
        }

        this.performSend(hexData);
        callback(null);
      }));
    speakerService
      .getCharacteristic(Characteristic.Mute)
      .on('set', whenAvailable((newValue, callback) => {
        if (!data || !data.volume || !data.volume.mute) {
          log(
            `${name} VolumeSelector: No mute data found. Ignoring request.`
          );
          callback(null);
          return;
        }
      
        const hexData = data.volume.mute;
        if (!hexData) {
          log(
            `${name} VolumeSelector: No IR code found for mute!`
          );
          callback(null);
          return;
        }

        this.performSend(hexData);
        callback(null);         
      }));

    this.serviceManagers.push(speakerService);

    if (data.inputs && data.inputs instanceof Array) {
      for (let i = 0; i < data.inputs.length; i++) {
        const input = data.inputs[i];
        const inputService = new Service.InputSource(`input${i}`, `input${i}`);

        inputService
          .setCharacteristic(Characteristic.Identifier, i)
          .setCharacteristic(Characteristic.ConfiguredName, input.name)
          .setCharacteristic(
            Characteristic.IsConfigured,
            Characteristic.IsConfigured.CONFIGURED
          )
          .setCharacteristic(
            Characteristic.InputSourceType,
            getInputType(input.type)
          );

        this.serviceManagers.push(inputService);
        this.serviceManager.service.addLinkedService(inputService);
      }
    }
  }
}

function getInputType(type) {
  if (!type) {
    return 0;
  }

  switch (type.toLowerCase()) {
    case 'other':
      return 0;
    case 'home_screen':
      return 1;
    case 'tuner':
      return 2;
    case 'hdmi':
      return 3;
    case 'composite_video':
      return 4;
    case 's_video':
      return 5;
    case 'component_video':
      return 6;
    case 'dvi':
      return 7;
    case 'airplay':
      return 8;
    case 'usb':
      return 9;
    case 'application':
      return 10;
  }
}

module.exports = TVAccessory;
